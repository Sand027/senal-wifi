'use strict';
// Identificación de dispositivos por lo que ellos mismos anuncian en la red local:
//  - mDNS / DNS-SD (Bonjour): Apple, Chromecast, Android TV, impresoras, bocinas, domótica.
//  - SSDP / UPnP: televisores, consolas, reproductores, routers.
// Solo se leen anuncios públicos de la LAN; no se abre sesión en ningún equipo.
const dgram = require('dgram');

const SERVICES = [
  '_device-info._tcp', '_airplay._tcp', '_raop._tcp', '_companion-link._tcp', '_rdlink._tcp', '_homekit._tcp', '_hap._tcp',
  '_googlecast._tcp', '_androidtvremote2._tcp', '_spotify-connect._tcp', '_amzn-wplay._tcp', '_amzn-alexa._tcp',
  '_ipp._tcp', '_ipps._tcp', '_printer._tcp', '_pdl-datastream._tcp', '_scanner._tcp', '_uscan._tcp',
  '_smb._tcp', '_workstation._tcp', '_ssh._tcp', '_sftp-ssh._tcp', '_http._tcp',
  '_esphomelib._tcp', '_miio._udp', '_matter._tcp', '_matterc._udp', '_hue._tcp', '_sonos._tcp', '_xbox._tcp', '_nvstream._tcp', '_roku._tcp',
];

function encodeName(name) {
  return Buffer.concat([...name.split('.').filter(Boolean).map((l) => { const b = Buffer.from(l); return Buffer.concat([Buffer.from([b.length]), b]); }), Buffer.from([0])]);
}
/** Consulta PTR con el bit QU: pide que respondan directo a nuestro puerto. */
function query(names) {
  const head = Buffer.alloc(12); head.writeUInt16BE(names.length, 4);
  return Buffer.concat([head, ...names.map((n) => Buffer.concat([encodeName(n), Buffer.from([0x00, 0x0c, 0x80, 0x01])]))]);
}
function readName(buf, off) {
  const labels = []; let end = -1; let hops = 0;
  while (off < buf.length && hops < 20) {
    const len = buf[off];
    if (len === 0) { off++; break; }
    if ((len & 0xc0) === 0xc0) { if (end < 0) end = off + 2; off = ((len & 0x3f) << 8) | buf[off + 1]; hops++; continue; }
    labels.push(buf.slice(off + 1, off + 1 + len).toString('utf8')); off += 1 + len;
  }
  return { name: labels.join('.'), labels, end: end < 0 ? off : end };
}
function parseMessage(msg) {
  const out = [];
  try {
    const qd = msg.readUInt16BE(4); const total = msg.readUInt16BE(6) + msg.readUInt16BE(8) + msg.readUInt16BE(10);
    let o = 12;
    for (let i = 0; i < qd; i++) o = readName(msg, o).end + 4;
    for (let i = 0; i < total && o < msg.length; i++) {
      const n = readName(msg, o); o = n.end;
      const type = msg.readUInt16BE(o); const rdlen = msg.readUInt16BE(o + 8); o += 10;
      const rec = { name: n.name, labels: n.labels, type };
      if (type === 12) rec.ptr = readName(msg, o);
      else if (type === 33) rec.target = readName(msg, o + 6).name;
      else if (type === 1 && rdlen === 4) rec.a = [...msg.slice(o, o + 4)].join('.');
      else if (type === 16) {
        rec.txt = {}; let p = o;
        while (p < o + rdlen) { const l = msg[p]; const kv = msg.slice(p + 1, p + 1 + l).toString('utf8'); const eq = kv.indexOf('='); if (eq > 0) rec.txt[kv.slice(0, eq).toLowerCase()] = kv.slice(eq + 1); p += 1 + l; }
      }
      out.push(rec); o += rdlen;
    }
  } catch { /* paquete truncado: se usa lo leído */ }
  return out;
}

const clean = (s) => String(s || '').replace(/\\(\d{3})/g, (_, d) => String.fromCharCode(Number(d))).replace(/\\(.)/g, '$1').replace(/^[0-9A-Fa-f]{12}@/, '').replace(/\s*\(\d+\)$/, '').trim();

/** Explora servicios mDNS. Devuelve Map ip -> { name, hostname, model, services[] } */
function mdnsBrowse(localIp, waitMs = 3000) {
  return new Promise((resolve) => {
    const byIp = new Map();
    const get = (ip) => { if (!byIp.has(ip)) byIp.set(ip, { services: new Set(), txt: {} }); return byIp.get(ip); };
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', () => resolve(new Map()));
    sock.on('message', (msg, rinfo) => {
      const d = get(rinfo.address);
      for (const r of parseMessage(msg)) {
        const svc = (r.name.match(/(_[a-z0-9-]+\._(?:tcp|udp))\.local$/i) || [])[1];
        if (r.type === 12 && r.ptr && svc) { d.services.add(svc.toLowerCase()); const inst = clean(r.ptr.labels[0]); if (inst && !inst.startsWith('_') && !d.instance) d.instance = inst; }
        if (r.type === 33 && r.target && !d.hostname) d.hostname = r.target.replace(/\.local\.?$/i, '');
        if (r.type === 1 && !d.hostname && /\.local$/i.test(r.name)) d.hostname = r.name.replace(/\.local$/i, '');
        if (r.type === 16) { Object.assign(d.txt, r.txt); const s2 = (r.name.match(/(_[a-z0-9-]+\._(?:tcp|udp))\.local$/i) || [])[1]; if (s2) d.services.add(s2.toLowerCase()); }
      }
    });
    sock.bind(0, localIp, () => {
      try { sock.setMulticastTTL(255); sock.setMulticastInterface(localIp); } catch { /* interfaz sin multicast */ }
      const send = () => { for (let i = 0; i < SERVICES.length; i += 8) sock.send(query(SERVICES.slice(i, i + 8).map((s) => `${s}.local`)), 5353, '224.0.0.251'); };
      send(); setTimeout(send, 900);
    });
    setTimeout(() => {
      try { sock.close(); } catch { /* ya cerrado */ }
      const out = new Map();
      for (const [ip, d] of byIp) {
        const t = d.txt;
        out.set(ip, {
          name: clean(t.fn || t.n || d.instance || '') || null,
          hostname: d.hostname || null,
          model: clean(t.md || t.model || t.ty || t.am || t.usb_mdl || '') || null,
          maker: clean(t.manufacturer || t.usb_mfg || t.mf || '') || null,
          services: [...d.services],
        });
      }
      resolve(out);
    }, waitMs);
  });
}

const tag = (xml, t) => { const m = new RegExp(`<${t}>([^<]*)</${t}>`, 'i').exec(xml); return m ? m[1].trim() : null; };

/** Explora dispositivos UPnP. Devuelve Map ip -> { name, model, maker, kind } */
function ssdpBrowse(localIp, waitMs = 2500, maxFetch = 24) {
  return new Promise((resolve) => {
    const locs = new Map();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', () => resolve(new Map()));
    sock.on('message', (buf, rinfo) => {
      const m = /^location:\s*(\S+)/im.exec(buf.toString());
      if (m && !locs.has(rinfo.address)) locs.set(rinfo.address, m[1]);
    });
    sock.bind(0, localIp, () => {
      const msg = Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n');
      try { sock.setMulticastInterface(localIp); } catch { /* */ }
      sock.send(msg, 1900, '239.255.255.250'); setTimeout(() => { try { sock.send(msg, 1900, '239.255.255.250'); } catch { /* */ } }, 700);
    });
    setTimeout(async () => {
      try { sock.close(); } catch { /* */ }
      const out = new Map();
      await Promise.all([...locs].slice(0, maxFetch).map(async ([ip, url]) => {
        try {
          // Solo se consulta la descripción si la sirve el mismo equipo que respondió
          if (new URL(url).hostname !== ip) return;
          const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 2500);
          const xml = await (await fetch(url, { signal: ctrl.signal })).text(); clearTimeout(t);
          out.set(ip, { name: tag(xml, 'friendlyName'), model: [tag(xml, 'modelName'), tag(xml, 'modelNumber')].filter(Boolean).join(' ') || null, maker: tag(xml, 'manufacturer'), kind: tag(xml, 'deviceType') });
        } catch { /* sin descripción */ }
      }));
      resolve(out);
    }, waitMs);
  });
}

/** Deduce el tipo de equipo a partir del modelo y los servicios anunciados. */
function typeFrom({ model = '', services = [], kind = '', name = '' }) {
  const m = `${model} ${name}`; const has = (s) => services.some((x) => x.startsWith(s));
  if (/^iPhone/i.test(model)) return 'phone';
  if (/^iPad/i.test(model)) return 'tablet';
  if (/^(Mac|iMac|MacBook)/i.test(model)) return 'computer';
  if (/^AppleTV/i.test(model) || has('_androidtvremote2') || has('_roku') || /MediaRenderer|tvdevice|dial/i.test(kind) || /\b(tv|bravia|roku|chromecast|fire ?tv|shield)\b/i.test(m)) return 'tv';
  if (/^AudioAccessory/i.test(model) || has('_sonos') || has('_amzn-alexa') || /\b(echo|homepod|nest (mini|audio|hub)|google home|sonos)\b/i.test(m)) return 'speaker';
  if (has('_googlecast')) return /\b(home|nest|mini|audio|speaker)\b/i.test(m) ? 'speaker' : 'tv';
  if (has('_ipp') || has('_ipps') || has('_printer') || has('_pdl-datastream') || /Printer/i.test(kind)) return 'printer';
  if (has('_xbox') || /\b(xbox|playstation|ps[45]|nintendo)\b/i.test(m)) return 'console';
  if (has('_esphomelib') || has('_miio') || has('_matter') || has('_hue') || has('_hap') || has('_homekit')) return 'iot';
  if (/InternetGatewayDevice|WLANAccessPoint/i.test(kind)) return 'network';
  if (has('_smb') || has('_workstation') || has('_ssh')) return 'computer';
  return null;
}

module.exports = { mdnsBrowse, ssdpBrowse, typeFrom, parseMessage, query };
