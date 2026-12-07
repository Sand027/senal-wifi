'use strict';
// UPnP IGD: estándar que casi todos los módems domésticos exponen en la LAN.
// Solo lectura: modelo, IP pública, tiempo encendido y contadores de tráfico. No requiere contraseña.
const dgram = require('dgram');

function discover(timeout = 2500) {
  return new Promise((resolve) => {
    const found = new Map();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const msg = (st) => Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`);
    sock.on('error', () => resolve([...found.values()]));
    sock.on('message', (buf, rinfo) => {
      const txt = buf.toString();
      const loc = /^location:\s*(.+)$/im.exec(txt);
      const st = /^st:\s*(.+)$/im.exec(txt);
      const server = /^server:\s*(.+)$/im.exec(txt);
      if (loc && !found.has(loc[1].trim())) found.set(loc[1].trim(), { location: loc[1].trim(), st: st && st[1].trim(), server: server && server[1].trim(), address: rinfo.address });
    });
    sock.bind(0, () => {
      for (const st of ['urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:schemas-upnp-org:device:InternetGatewayDevice:2', 'urn:dslforum-org:device:InternetGatewayDevice:1'])
        sock.send(msg(st), 1900, '239.255.255.250');
    });
    setTimeout(() => { try { sock.close(); } catch { /* */ } resolve([...found.values()]); }, timeout);
  });
}

const tag = (xml, t) => { const m = new RegExp(`<${t}>([^<]*)</${t}>`, 'i').exec(xml); return m ? m[1].trim() : null; };

async function fetchText(url, opts = {}, ms = 4000) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try { const r = await fetch(url, { ...opts, signal: ctrl.signal }); return { status: r.status, text: await r.text(), headers: r.headers }; } finally { clearTimeout(t); }
}

function services(xml, base) {
  const out = [];
  const re = /<service>([\s\S]*?)<\/service>/gi; let m;
  while ((m = re.exec(xml))) {
    const s = m[1];
    out.push({ type: tag(s, 'serviceType'), control: new URL(tag(s, 'controlURL') || '/', base).toString() });
  }
  return out;
}

const xmlEsc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
async function soap(control, type, action, args = null) {
  const inner = args ? Object.entries(args).map(([k, v]) => `<${k}>${xmlEsc(v)}</${k}>`).join('') : '';
  const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${type}">${inner}</u:${action}></s:Body></s:Envelope>`;
  const r = await fetchText(control, { method: 'POST', body, headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${type}#${action}"` } });
  if (r.status !== 200) throw new Error(`SOAP ${action} ${r.status}`);
  return r.text;
}

const cache = new Map();

/** Descripción del IGD del gateway (se recuerda 10 min: leer contadores no repite el descubrimiento de 2-3 s). */
async function describe(gatewayIp) {
  const dev = cache.get(gatewayIp);
  if (dev && Date.now() - dev.at < 600000) return { dev, xml: dev.xml };
  let all = await discover();
  let found = all.find((d) => d.address === gatewayIp) || null;
  if (!found) { all = await discover(3500); found = all.find((d) => d.address === gatewayIp) || null; } // SSDP va por UDP: un reintento
  if (!found) return { dev: null, others: all.map((d) => d.address) };
  const xml = (await fetchText(found.location)).text;
  cache.set(gatewayIp, { ...found, xml, at: Date.now() });
  return { dev: found, xml };
}

/** Servicio WANIPConnection/WANPPPConnection del gateway, o null si no tiene UPnP. */
async function wanService(gatewayIp) {
  const { dev, xml } = await describe(gatewayIp);
  if (!dev) return null;
  return services(xml, dev.location).find((s) => /WAN(IP|PPP)Connection/.test(s.type || '')) || null;
}

/** Abre un puerto temporal en el router (se borra solo al vencer leaseSeconds). */
async function addPortMapping(gatewayIp, { port, internalClient, protocol = 'TCP', leaseSeconds = 120, description = 'Senal prueba' }) {
  const svc = await wanService(gatewayIp);
  if (!svc) throw new Error('El router no tiene UPnP activo');
  await soap(svc.control, svc.type, 'AddPortMapping', { NewRemoteHost: '', NewExternalPort: port, NewProtocol: protocol, NewInternalPort: port, NewInternalClient: internalClient, NewEnabled: 1, NewPortMappingDescription: description, NewLeaseDuration: leaseSeconds });
  return true;
}
async function deletePortMapping(gatewayIp, { port, protocol = 'TCP' }) {
  const svc = await wanService(gatewayIp);
  if (!svc) return false;
  await soap(svc.control, svc.type, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: port, NewProtocol: protocol });
  return true;
}

/** Lee la información del gateway por UPnP. */
async function gatewayInfo(gatewayIp) {
  const { dev, xml, others } = await describe(gatewayIp);
  if (!dev) return { available: false, others };
  const info = {
    available: true,
    address: dev.address,
    server: dev.server,
    friendlyName: tag(xml, 'friendlyName'),
    manufacturer: tag(xml, 'manufacturer'),
    modelName: tag(xml, 'modelName'),
    modelNumber: tag(xml, 'modelNumber'),
  };
  const svcs = services(xml, dev.location);
  const wanIp = svcs.find((s) => /WAN(IP|PPP)Connection/.test(s.type || ''));
  const common = svcs.find((s) => /WANCommonInterfaceConfig/.test(s.type || ''));
  try {
    if (wanIp) {
      info.externalIp = tag(await soap(wanIp.control, wanIp.type, 'GetExternalIPAddress'), 'NewExternalIPAddress');
      const st = await soap(wanIp.control, wanIp.type, 'GetStatusInfo');
      info.connectionStatus = tag(st, 'NewConnectionStatus');
      info.uptimeSeconds = Number(tag(st, 'NewUptime')) || null;
    }
  } catch { /* algunos módems no implementan todo */ }
  try {
    if (common) {
      const link = await soap(common.control, common.type, 'GetCommonLinkProperties');
      info.linkDown = Number(tag(link, 'NewLayer1DownstreamMaxBitRate')) || null;
      info.linkUp = Number(tag(link, 'NewLayer1UpstreamMaxBitRate')) || null;
      info.wanAccessType = tag(link, 'NewWANAccessType');
      info.bytesReceived = Number(tag(await soap(common.control, common.type, 'GetTotalBytesReceived'), 'NewTotalBytesReceived')) || null;
      info.bytesSent = Number(tag(await soap(common.control, common.type, 'GetTotalBytesSent'), 'NewTotalBytesSent')) || null;
    }
  } catch { /* opcional */ }
  return info;
}

module.exports = { discover, gatewayInfo, wanService, addPortMapping, deletePortMapping, fetchText, tag };
