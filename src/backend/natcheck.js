'use strict';
// Comprueba si el doble NAT está mitigado (DMZ o reenvío en el módem del proveedor hacia tu router).
// Método: se abre por UPnP un puerto TCP temporal en TU router hacia este equipo, se escucha en él
// y se pide a un servicio público (ifconfig.co) que intente conectarse a tu IP pública en ese puerto.
// Si la conexión llega desde internet, el módem del proveedor está reenviando el tráfico: mitigado.
// El puerto se borra al terminar y, por si acaso, vence solo a los 2 minutos.
const net = require('net');
const upnp = require('./router/upnp');
const ps = require('./ps');

const isPrivate = (ip) => /^(::ffff:)?(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip || '');

function listen() {
  return new Promise((resolve, reject) => {
    const hits = [];
    const srv = net.createServer((s) => { hits.push(s.remoteAddress); s.end('HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nsenal'); s.on('error', () => {}); });
    let tries = 0;
    const attempt = () => {
      const port = 40000 + Math.floor(Math.random() * 20000);
      srv.once('error', (e) => { if (e.code === 'EADDRINUSE' && ++tries < 5) attempt(); else reject(e); });
      srv.listen(port, '0.0.0.0', () => resolve({ srv, port, hits }));
    };
    attempt();
  });
}

async function externalProbe(port, ms = 9000) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(`https://ifconfig.co/port/${port}`, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    return { reachable: !!j.reachable, ip: j.ip || null };
  } finally { clearTimeout(t); }
}

function hairpin(ip, port, ms = 3000) {
  return new Promise((resolve) => {
    const c = net.connect({ host: ip, port, timeout: ms }, () => { c.destroy(); resolve(true); });
    c.on('error', () => resolve(false)); c.on('timeout', () => { c.destroy(); resolve(false); });
  });
}

/** ¿Tiene este programa una regla de entrada permitida en el Firewall de Windows? (null = no se sabe) */
async function firewallAllows(program) {
  try {
    const esc = program.replace(/'/g, "''");
    const r = await ps.command(`$f = Get-NetFirewallApplicationFilter -Program '${esc}' -ErrorAction SilentlyContinue; $n = @($f | Get-NetFirewallRule | Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' }).Count; @{ rules = $n } | ConvertTo-Json -Compress`, 15000);
    return r && typeof r.rules === 'number' ? r.rules > 0 : null;
  } catch { return null; }
}

/**
 * @param {{gateway:string, localIp:string, program?:string}} p
 * @returns {Promise<{status:'mitigated'|'unmitigated'|'unknown', method?:string, reason?:string, at:number}>}
 */
async function check({ gateway, localIp, program = process.execPath }) {
  const at = Date.now();
  let svc = null;
  try { svc = await upnp.wanService(gateway); } catch { /* sin UPnP */ }
  if (!svc) return { status: 'unknown', at, reason: 'Tu router no tiene UPnP activo, así que no se pudo abrir el puerto de prueba.' };

  // El permiso del firewall se mira ANTES de escuchar: si Windows lo pide durante la prueba, la bloquea
  const fwBefore = await firewallAllows(program);
  let l;
  try { l = await listen(); } catch (e) { return { status: 'unknown', at, reason: `No se pudo abrir el puerto local de prueba (${e.code || e.message}).` }; }
  const { srv, port, hits } = l;
  let mapped = false;
  try {
    try { await upnp.addPortMapping(gateway, { port, internalClient: localIp, leaseSeconds: 120 }); mapped = true; } catch (e) {
      return { status: 'unknown', at, reason: `Tu router rechazó abrir el puerto de prueba por UPnP (${e.message}).` };
    }
    let ext = null; let extError = null;
    try { ext = await externalProbe(port); } catch (e) { extError = e.name === 'AbortError' ? 'tiempo agotado' : e.message; }
    const fromInternet = hits.some((ip) => !isPrivate(ip));
    if ((ext && ext.reachable) || fromInternet) return { status: 'mitigated', method: 'external', at, reason: 'Un servidor externo se conectó al puerto de prueba: el módem del proveedor reenvía el tráfico a tu router.' };
    // Sin respuesta externa: prueba por bucle NAT (de tu red hacia tu propia IP pública)
    if (ext && ext.ip && await hairpin(ext.ip, port) && hits.length) return { status: 'mitigated', method: 'hairpin', at, reason: 'El módem del proveedor reenvía tu IP pública hacia tu router (comprobado desde dentro de la red).' };
    if (!ext) return { status: 'unknown', at, reason: `No se pudo consultar el servicio de comprobación externa (${extError}).` };
    if (fwBefore !== true) return { status: 'unknown', at, firewall: true, reason: 'El Firewall de Windows pudo bloquear la prueba. Si Windows pidió permiso para Señal, acéptalo (redes privadas o públicas, según tu red) y vuelve a comprobar.' };
    return { status: 'unmitigated', method: 'external', at, reason: 'Desde internet no se llega a tu router: el módem del proveedor no tiene DMZ ni reenvío hacia él.' };
  } finally {
    if (mapped) { try { await upnp.deletePortMapping(gateway, { port }); } catch { /* vence sola a los 2 min */ } }
    try { srv.close(); } catch { /* */ }
  }
}

module.exports = { check, isPrivate };
