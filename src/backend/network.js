'use strict';
const dns = require('dns');
const ps = require('./ps');

async function config() {
  const r = await ps.script('net.ps1', ['-Mode', 'config'], 30000);
  const adapters = r.adapters || [];
  return { primary: adapters[0] || null, adapters };
}

async function ping(targets, count = 8) {
  const r = await ps.script('net.ps1', ['-Mode', 'ping', '-Targets', targets.join(','), '-Count', String(count)], 60000);
  return r.results || [];
}

const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip || '');

/** Primeros saltos: detecta si hay un módem del proveedor antes del router (doble NAT). */
async function trace() {
  const r = await ps.script('net.ps1', ['-Mode', 'trace', '-Hops', '4'], 30000);
  const hops = r.hops || [];
  const privateHops = hops.filter((h) => h.address && isPrivate(h.address));
  const cgnat = hops.some((h) => h.address && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h.address));
  return {
    hops,
    doubleNat: privateHops.filter((h) => !/^100\./.test(h.address)).length >= 2,
    cgnat,
    upstreamModem: privateHops.length >= 2 ? privateHops[1].address : null,
  };
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

/** Compara la velocidad de respuesta de los DNS configurados vs públicos. */
async function dnsBenchmark(current = []) {
  const candidates = [
    ...current.map((ip) => ({ ip, name: 'Tu DNS actual' })),
    { ip: '1.1.1.1', name: 'Cloudflare' },
    { ip: '8.8.8.8', name: 'Google' },
    { ip: '9.9.9.9', name: 'Quad9' },
  ];
  const domains = ['google.com', 'youtube.com', 'netflix.com', 'whatsapp.net', 'microsoft.com', 'amazon.com'];
  const out = [];
  for (const c of candidates) {
    const r = new dns.promises.Resolver({ timeout: 1500, tries: 1 });
    r.setServers([c.ip]);
    const times = []; let fails = 0;
    for (const d of domains) {
      // subdominio aleatorio = evita la caché del DNS y mide su velocidad real de resolución
      const host = Math.random() < 0.5 ? d : `www.${d}`;
      const t0 = process.hrtime.bigint();
      try { await withTimeout(r.resolve4(host), 2000); times.push(Number(process.hrtime.bigint() - t0) / 1e6); } catch { fails++; }
    }
    times.sort((a, b) => a - b);
    const median = times.length ? times[Math.floor(times.length / 2)] : null;
    out.push({ ...c, median: median && Math.round(median), fails });
  }
  return out;
}

module.exports = { config, ping, trace, dnsBenchmark, isPrivate };
