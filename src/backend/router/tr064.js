'use strict';
// Conector TR-064 (estándar del Broadband Forum). Lo implementan FRITZ!Box y algunos módems de operador.
// Usa SOAP sobre HTTP con autenticación Digest.
const crypto = require('crypto');
const { tag } = require('./upnp');

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

function create({ host, user = '', password, port = 49000 }) {
  const base = `http://${host}:${port}`;
  let svc = [];
  let digest = null; let nc = 0;

  function authHeader(method, uri) {
    if (!digest) return {};
    nc++; const ncs = nc.toString(16).padStart(8, '0'); const cnonce = crypto.randomBytes(8).toString('hex');
    const ha1 = md5(`${user}:${digest.realm}:${password}`); const ha2 = md5(`${method}:${uri}`);
    const response = digest.qop ? md5(`${ha1}:${digest.nonce}:${ncs}:${cnonce}:auth:${ha2}`) : md5(`${ha1}:${digest.nonce}:${ha2}`);
    let h = `Digest username="${user}", realm="${digest.realm}", nonce="${digest.nonce}", uri="${uri}", response="${response}"`;
    if (digest.qop) h += `, qop=auth, nc=${ncs}, cnonce="${cnonce}"`;
    if (digest.opaque) h += `, opaque="${digest.opaque}"`;
    return { Authorization: h };
  }

  async function soap(type, action, args = {}) {
    const s = svc.find((x) => x.type === type);
    if (!s) throw new Error(`El equipo no ofrece ${type}`);
    const uri = new URL(s.control).pathname;
    const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${type}">${Object.entries(args).map(([k, v]) => `<${k}>${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(`${base}${uri}`, { method: 'POST', body, headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `${type}#${action}`, ...authHeader('POST', uri) } });
      if (r.status === 401) {
        const w = r.headers.get('www-authenticate') || '';
        const g = (k) => { const m = new RegExp(`${k}="([^"]*)"`).exec(w); return m && m[1]; };
        digest = { realm: g('realm'), nonce: g('nonce'), qop: /qop=/.test(w) ? 'auth' : null, opaque: g('opaque') }; nc = 0;
        if (attempt === 1) throw new Error('Usuario o contraseña incorrectos');
        continue;
      }
      const text = await r.text();
      if (r.status !== 200) throw new Error(`TR-064 ${action}: ${tag(text, 'errorDescription') || r.status}`);
      return text;
    }
    throw new Error('Sin respuesta');
  }

  const wlanTypes = () => svc.filter((s) => /WLANConfiguration:\d/.test(s.type)).map((s) => s.type).sort();

  return {
    id: 'tr064',
    capabilities: { channel: true, width: false, password: true, clients: true },
    async connect() {
      const r = await fetch(`${base}/tr64desc.xml`);
      if (!r.ok) throw new Error('Este equipo no tiene TR-064 activado');
      const xml = await r.text();
      svc = [];
      const re = /<service>([\s\S]*?)<\/service>/gi; let m;
      while ((m = re.exec(xml))) svc.push({ type: tag(m[1], 'serviceType'), control: new URL(tag(m[1], 'controlURL'), base).toString() });
      await this.getWifi(); // valida credenciales
      return true;
    },
    async getWifi() {
      const out = [];
      // Convención TR-064: WLANConfiguration:1 = 2.4 GHz, :2 = 5 GHz, :3 = invitados u otra banda
      const types = wlanTypes();
      for (let i = 0; i < types.length; i++) {
        const t = types[i];
        const x = await soap(t, 'GetInfo');
        const ch = Number(tag(x, 'NewChannel')) || 0;
        const band = ch > 14 ? '5' : ch > 0 ? '2.4' : (i === 1 ? '5' : '2.4');
        out.push({ id: t, band, channel: ch || 'auto', ssid: tag(x, 'NewSSID'), enabled: tag(x, 'NewEnable') === '1' });
      }
      return out;
    },
    async setChannel(band, channel) {
      const r = (await this.getWifi()).find((x) => x.band === band);
      if (!r) throw new Error(`No hay radio de ${band} GHz`);
      await soap(r.id, 'SetChannel', { NewChannel: channel });
      return { ok: true };
    },
    async setPassword(band, key) {
      const radios = (await this.getWifi()).filter((r) => band === 'all' || r.band === band);
      for (const r of radios) {
        const cur = await soap(r.id, 'GetSecurityKeys');
        await soap(r.id, 'SetSecurityKeys', {
          NewWEPKey0: tag(cur, 'NewWEPKey0') || '', NewWEPKey1: tag(cur, 'NewWEPKey1') || '', NewWEPKey2: tag(cur, 'NewWEPKey2') || '', NewWEPKey3: tag(cur, 'NewWEPKey3') || '',
          NewPreSharedKey: tag(cur, 'NewPreSharedKey') || '', NewKeyPassphrase: key,
        });
      }
      return { ok: true, changed: radios.length };
    },
    async getClients() {
      const t = svc.find((s) => /Hosts:1/.test(s.type)); if (!t) return [];
      const n = Number(tag(await soap(t.type, 'GetHostNumberOfEntries'), 'NewHostNumberOfEntries')) || 0;
      const out = [];
      for (let i = 0; i < Math.min(n, 200); i++) {
        const x = await soap(t.type, 'GetGenericHostEntry', { NewIndex: i });
        if (tag(x, 'NewActive') !== '1') continue;
        out.push({ mac: (tag(x, 'NewMACAddress') || '').toLowerCase(), ip: tag(x, 'NewIPAddress'), name: tag(x, 'NewHostName'), iface: tag(x, 'NewInterfaceType') });
      }
      return out;
    },
  };
}

module.exports = { create };
