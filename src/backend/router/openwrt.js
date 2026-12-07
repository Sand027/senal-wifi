'use strict';
// Conector OpenWrt mediante la API oficial ubus (JSON-RPC) que usa LuCI.
const NULL_SID = '00000000000000000000000000000000';

function create({ host, user = 'root', password }) {
  let sid = null;
  const url = `http://${host}/ubus`;
  let id = 1;

  async function call(object, method, args = {}, session = sid) {
    const r = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: id++, method: 'call', params: [session, object, method, args] }),
    });
    const j = await r.json();
    if (j.error) throw new Error(`ubus: ${j.error.message}`);
    const [code, data] = j.result || [];
    if (code !== 0) throw new Error(code === 6 ? 'Permiso denegado (usuario/contraseña)' : `ubus ${object}.${method} código ${code}`);
    return data;
  }

  const widthFromHtmode = (h = '') => { const m = /(\d+)/.exec(h); return m ? Number(m[1]) : 20; };
  const bandOf = (dev) => (dev.band ? (dev.band === '2g' ? '2.4' : dev.band === '5g' ? '5' : '6') : (/a/.test(dev.hwmode || '') ? '5' : '2.4'));

  return {
    id: 'openwrt',
    capabilities: { channel: true, width: true, password: true, clients: true },
    async connect() {
      const d = await call('session', 'login', { username: user, password }, NULL_SID);
      sid = d.ubus_rpc_session;
      return true;
    },
    async getWifi() {
      const { values } = await call('uci', 'get', { config: 'wireless' });
      const radios = Object.entries(values).filter(([, v]) => v['.type'] === 'wifi-device');
      const ifaces = Object.entries(values).filter(([, v]) => v['.type'] === 'wifi-iface');
      return radios.map(([name, r]) => ({
        id: name, band: bandOf(r), channel: r.channel === 'auto' ? 'auto' : Number(r.channel), width: widthFromHtmode(r.htmode), htmode: r.htmode,
        networks: ifaces.filter(([, i]) => i.device === name).map(([iname, i]) => ({ id: iname, ssid: i.ssid, encryption: i.encryption })),
      }));
    },
    async setChannel(band, channel, width) {
      const radios = await this.getWifi();
      const r = radios.find((x) => x.band === band);
      if (!r) throw new Error(`No hay radio de ${band} GHz`);
      const values = { channel: String(channel) };
      if (width && r.htmode) values.htmode = r.htmode.replace(/\d+/, String(width));
      await call('uci', 'set', { config: 'wireless', section: r.id, values });
      await call('uci', 'commit', { config: 'wireless' });
      return { ok: true, radio: r.id };
    },
    async setPassword(band, key) {
      const radios = await this.getWifi();
      const targets = radios.filter((r) => band === 'all' || r.band === band).flatMap((r) => r.networks);
      for (const n of targets) await call('uci', 'set', { config: 'wireless', section: n.id, values: { key } });
      await call('uci', 'commit', { config: 'wireless' });
      return { ok: true, changed: targets.length };
    },
    async getClients() {
      let leases = [];
      try { leases = (await call('luci-rpc', 'getDHCPLeases', {})).dhcp_leases || []; } catch { /* LuCI antiguo */ }
      const out = [];
      try {
        const { devices } = await call('iwinfo', 'devices', {});
        for (const dev of devices || []) {
          const { results } = await call('iwinfo', 'assoclist', { device: dev });
          for (const c of results || []) {
            const mac = c.mac.toLowerCase(); const l = leases.find((x) => x.macaddr.toLowerCase() === mac);
            out.push({ mac, ip: l && l.ipaddr, name: l && l.hostname, rssi: c.signal, iface: dev });
          }
        }
      } catch { /* sin iwinfo */ }
      return out;
    },
  };
}

module.exports = { create };
