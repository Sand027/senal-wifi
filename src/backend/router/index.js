'use strict';
const https = require('https');
const http = require('http');
const upnp = require('./upnp');
const vendors = require('./vendors');
const openwrt = require('./openwrt');
const tr064 = require('./tr064');
const huawei = require('./huawei');
const oui = require('../oui');

// GET simple que acepta el certificado autofirmado del módem (solo IPs privadas de la LAN)
function get(url, ms = 4000) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.get(url, { timeout: ms, rejectUnauthorized: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (body.length < 200000) body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

async function fingerprint(ip) {
  let r = await get(`http://${ip}/`);
  let adminUrl = `http://${ip}/`;
  if (!r || r.status >= 400) { const s = await get(`https://${ip}/`); if (s) { r = s; adminUrl = `https://${ip}/`; } }
  if (!r) return { reachable: false, adminUrl };
  let body = r.body || '';
  // Seguir una redirección por meta-refresh o JS simple
  const m = /url=([^"'>\s]+)/i.exec(body) || /location(?:\.href)?\s*=\s*["']([^"']+)/i.exec(body);
  if (m && body.length < 3000) { const next = await get(new URL(m[1], adminUrl).toString()); if (next) body += next.body || ''; }
  if (r.status >= 300 && r.status < 400 && r.headers.location) {
    const next = await get(new URL(r.headers.location, adminUrl).toString()); if (next) body += next.body || '';
  }
  const title = (/<title[^>]*>([^<]*)<\/title>/i.exec(body) || [])[1] || '';
  return { reachable: true, adminUrl, server: r.headers.server || '', title: title.trim(), body };
}

/**
 * Identifica el gateway (y el módem del proveedor si hay doble NAT).
 * @param {{gateway:string, gatewayMac?:string, upstream?:string}} p
 */
async function detect({ gateway, gatewayMac, upstream }) {
  const [fp, up] = await Promise.all([fingerprint(gateway), upnp.gatewayInfo(gateway).catch(() => null)]);
  const vendorOui = gatewayMac ? oui.vendor(gatewayMac) : '';
  const v = vendors.identify({ body: fp.body || '', server: fp.server || '', upnp: up && up.available ? up : null, ouiVendor: vendorOui });
  const main = {
    ip: gateway, role: 'router', reachable: fp.reachable, adminUrl: fp.adminUrl, title: fp.title, server: fp.server,
    vendor: v, ouiVendor: vendorOui, upnp: up && up.available ? up : null,
    model: up && up.available ? [up.manufacturer, up.modelName].filter(Boolean).join(' ') : null,
  };
  let isp = null;
  if (upstream && upstream !== gateway) {
    const fp2 = await fingerprint(upstream);
    const v2 = vendors.identify({ body: fp2.body || '', server: fp2.server || '' });
    const body2 = (fp2.body || '').replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    const model2 = (/\b((?:HG|EG|HN)8\d{3}[A-Za-z0-9]*(?:-\d+)?)\b/.exec(body2) || [])[1] || null;
    isp = { ip: upstream, role: 'isp-modem', reachable: fp2.reachable, adminUrl: fp2.adminUrl, title: fp2.title, vendor: v2, model: model2, telmex: /telmex/i.test(body2) };
  }
  return { main, isp };
}

function connector(kind, opts) {
  if (kind === 'openwrt') return openwrt.create(opts);
  if (kind === 'tr064') return tr064.create(opts);
  if (kind === 'huawei') return huawei.create(opts);
  throw new Error('Este equipo se configura con el asistente sobre su página web');
}

module.exports = { detect, connector, fingerprint };
