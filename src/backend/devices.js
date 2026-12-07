'use strict';
// Descubrimiento de dispositivos en la red local sin acceso al módem:
// 1) Se envía un paquete UDP a cada IP de la subred (NetBIOS 137 y mDNS 5353). Esto obliga a
//    Windows a resolver la MAC (ARP) y, de paso, los equipos que responden nos dan su nombre.
// 2) Se lee la tabla ARP (vecinos) de la interfaz.
// 3) Se intenta nombre inverso por el DNS del router (muchos módems registran el nombre DHCP).
const dgram = require('dgram');
const os = require('os');
const dns = require('dns');
const ps = require('./ps');
const oui = require('./oui');
const names = require('./names');

// Nombres de servicio genéricos que no identifican al equipo
const GENERIC = /^(spotifyconnect|airplay|none|linux|localhost|android|unknown)([ #-]*\d+)?$/i;
const good = (s) => (s && !GENERIC.test(String(s).trim()) ? String(s).trim() : null);

const ipToInt = (ip) => ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
const intToIp = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');

function hostsOf(ip, prefix) {
  const p = Math.max(prefix, 22); // como máximo 1022 equipos para no tardar
  const mask = p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0;
  const net = (ipToInt(ip) & mask) >>> 0;
  const bcast = (net | (~mask >>> 0)) >>> 0;
  const out = [];
  if (bcast - net > 4096) return out;
  for (let n = net + 1; n < bcast; n++) out.push(intToIp(n));
  return out;
}

// --- NetBIOS (nombres de equipos Windows / Samba) ---
const NBSTAT = Buffer.from('a1b200000001000000000000' + '20434b4141414141414141414141414141414141414141414141414141414141' + '00' + '00210001', 'hex');
function parseNbstat(msg) {
  try {
    let o = 12 + 34 + 4 + 4 + 2; // cabecera + nombre + tipo/clase + ttl + rdlength
    const n = msg[o]; o += 1;
    for (let i = 0; i < n; i++) {
      const name = msg.slice(o, o + 15).toString('latin1').trim();
      const suffix = msg[o + 15]; const flags = msg.readUInt16BE(o + 16);
      if (suffix === 0x00 && !(flags & 0x8000) && name) return name;
      o += 18;
    }
  } catch { /* respuesta incompleta */ }
  return null;
}

// --- mDNS unicast (iPhone, Mac, Android, Linux con Avahi) ---
function ptrQuery(ip) {
  const qname = ip.split('.').reverse().join('.') + '.in-addr.arpa';
  const parts = qname.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)]));
  return Buffer.concat([Buffer.from('000000000001000000000000', 'hex'), ...parts, Buffer.from('00000c0001', 'hex')]);
}
function readName(buf, off, depth = 0) {
  const labels = []; let jumped = false; let end = off;
  while (off < buf.length && depth < 10) {
    const len = buf[off];
    if (len === 0) { off++; break; }
    if ((len & 0xc0) === 0xc0) { if (!jumped) end = off + 2; off = ((len & 0x3f) << 8) | buf[off + 1]; jumped = true; depth++; continue; }
    labels.push(buf.slice(off + 1, off + 1 + len).toString('utf8')); off += 1 + len;
  }
  return { name: labels.join('.'), end: jumped ? end : off };
}
function parsePtr(msg) {
  try {
    const qd = msg.readUInt16BE(4); const an = msg.readUInt16BE(6);
    let o = 12;
    for (let i = 0; i < qd; i++) o = readName(msg, o).end + 4;
    for (let i = 0; i < an; i++) {
      o = readName(msg, o).end;
      const type = msg.readUInt16BE(o); const rdlen = msg.readUInt16BE(o + 8); o += 10;
      if (type === 12) return readName(msg, o).name.replace(/\.local\.?$/, '');
      o += rdlen;
    }
  } catch { /* ignorar */ }
  return null;
}

function probe(hosts, waitMs = 2500) {
  return new Promise((resolve) => {
    const names = new Map();
    const sock = dgram.createSocket('udp4');
    sock.on('error', () => {});
    sock.on('message', (msg, rinfo) => {
      const n = rinfo.port === 137 ? parseNbstat(msg) : parsePtr(msg);
      if (n && !names.has(rinfo.address)) names.set(rinfo.address, n);
    });
    sock.bind(0, async () => {
      for (let i = 0; i < hosts.length; i++) {
        sock.send(NBSTAT, 137, hosts[i]);
        sock.send(ptrQuery(hosts[i]), 5353, hosts[i]);
        if (i % 64 === 63) await new Promise((r) => setTimeout(r, 15));
      }
      setTimeout(() => { try { sock.close(); } catch { /* ya cerrado */ } resolve(names); }, waitMs);
    });
  });
}

async function reverseNames(ips, server) {
  const r = new dns.promises.Resolver({ timeout: 800, tries: 1 });
  if (server) r.setServers([server]);
  const out = new Map();
  await Promise.all(ips.map(async (ip) => {
    try { const n = await r.reverse(ip); if (n && n[0]) out.set(ip, n[0].replace(/\.(lan|local|home|localdomain)\.?$/i, '')); } catch { /* sin nombre */ }
  }));
  return out;
}

/**
 * @param {object} adapter adaptador activo (de network.config())
 * @param {object} store   almacenamiento para recordar dispositivos conocidos
 */
async function discover(adapter, store, routerClients = []) {
  if (!adapter || !adapter.ip) throw new Error('No hay conexión de red activa');
  const hosts = hostsOf(adapter.ip, adapter.prefix || 24).filter((h) => h !== adapter.ip);
  const [probed, mdns, ssdp] = await Promise.all([probe(hosts), names.mdnsBrowse(adapter.ip).catch(() => new Map()), names.ssdpBrowse(adapter.ip).catch(() => new Map())]);
  const byMac = new Map(routerClients.filter((c) => c.mac).map((c) => [c.mac.toLowerCase(), c]));
  const arp = await ps.script('net.ps1', ['-Mode', 'neighbors', '-IfIndex', String(adapter.ifIndex)], 30000);
  const neigh = (arp.neighbors || []).filter((n) => hosts.includes(n.ip));
  const rev = await reverseNames(neigh.map((n) => n.ip), adapter.gateway);

  const known = (store && store.get('devices')) || {};
  const now = Date.now();
  // Las primeras horas solo aprendemos (los equipos dormidos aparecen poco a poco y no son "nuevos")
  let since = store && store.get('devicesSince');
  if (!since) { since = now; store && store.set('devicesSince', since); }
  const learning = now - since < 12 * 3600 * 1000;
  const list = [];
  const self = { ip: adapter.ip, mac: adapter.mac, state: 'Self' };
  for (const n of [self, ...neigh]) {
    const prev = known[n.mac] || {};
    const randomized = oui.isRandomized(n.mac);
    const vendor = oui.vendor(n.mac);
    const md = mdns.get(n.ip) || {}; const sd = ssdp.get(n.ip) || {}; const rc = byMac.get(n.mac) || {};
    // Orden de confianza: nombre que anuncia el equipo, el que conoce el router, NetBIOS/DNS, último visto
    const hostname = good(md.name) || good(sd.name) || good(rc.name) || good(probed.get(n.ip)) || good(md.hostname) || good(rev.get(n.ip)) || prev.lastName || null;
    const model = md.model || sd.model || prev.model || null;
    const maker = md.maker || sd.maker || null;
    const seenType = names.typeFrom({ model: model || '', services: md.services || [], kind: sd.kind || '', name: hostname || '' });
    const name = prev.alias || (n.state === 'Self' ? os.hostname() : hostname);
    const d = {
      mac: n.mac,
      ip: n.ip,
      name,
      hostname,
      model,
      alias: prev.alias || null,
      vendor: vendor || maker,
      randomized,
      type: prev.type || seenType || oui.guessType({ name: name || '', vendor: vendor || maker || '', randomized }),
      typeLocked: !!prev.type,
      isGateway: n.ip === adapter.gateway,
      isSelf: n.state === 'Self',
      online: true,
      firstSeen: prev.firstSeen || now,
      lastSeen: now,
      isNew: !prev.firstSeen && !learning,
      trusted: !!prev.trusted,
    };
    if (d.isGateway) d.type = 'router';
    if (d.isSelf) d.type = 'computer';
    list.push(d);
    known[n.mac] = { ...prev, firstSeen: d.firstSeen, lastSeen: now, lastIp: n.ip, lastName: d.hostname || prev.lastName, vendor: vendor || maker || prev.vendor, model: model || prev.model };
  }
  // Dispositivos vistos antes que ahora no respondieron
  const onlineMacs = new Set(list.map((d) => d.mac));
  for (const [mac, k] of Object.entries(known)) {
    if (onlineMacs.has(mac)) continue;
    list.push({ mac, ip: k.lastIp, name: k.alias || k.lastName || null, hostname: k.lastName || null, model: k.model || null, alias: k.alias || null, vendor: k.vendor || null,
      randomized: oui.isRandomized(mac), type: k.type || oui.guessType({ name: k.lastName || '', vendor: k.vendor || '', randomized: oui.isRandomized(mac) }),
      online: false, firstSeen: k.firstSeen, lastSeen: k.lastSeen, trusted: !!k.trusted });
  }
  if (store) store.set('devices', known);
  list.sort((a, b) => (b.online - a.online) || (b.isGateway - a.isGateway) || (b.isSelf - a.isSelf) || ipToInt(a.ip || '0.0.0.0') - ipToInt(b.ip || '0.0.0.0'));
  return { devices: list, scanned: hosts.length, at: now, learning };
}

function rename(store, mac, alias, type) {
  const known = store.get('devices') || {};
  known[mac] = { ...(known[mac] || {}), alias: alias || null, ...(type ? { type } : {}), trusted: true };
  store.set('devices', known);
}

function forget(store, mac) {
  const known = store.get('devices') || {};
  delete known[mac];
  store.set('devices', known);
}

module.exports = { discover, rename, forget, hostsOf };
