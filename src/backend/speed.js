'use strict';
// Prueba de velocidad contra los servidores públicos de Cloudflare (speed.cloudflare.com).
// Varias conexiones en paralelo durante un tiempo fijo, igual que los medidores comerciales.
const BASE = 'https://speed.cloudflare.com';

async function latency(samples = 8) {
  const times = [];
  for (let i = 0; i < samples; i++) {
    const t0 = performance.now();
    try { const r = await fetch(`${BASE}/__down?bytes=0`, { cache: 'no-store', signal: AbortSignal.timeout(3000) }); await r.arrayBuffer(); if (r.ok) times.push(performance.now() - t0); } catch { /* perdido */ }
  }
  const sorted = [...times].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const med = sorted.length ? (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2 : null;
  let jit = 0; for (let i = 1; i < times.length; i++) jit += Math.abs(times[i] - times[i - 1]);
  return { ping: med == null ? null : Math.round(med), jitter: times.length > 1 ? Math.round(jit / (times.length - 1)) : null };
}

async function download(seconds, streams, onProgress) {
  let bytes = 0; const t0 = performance.now(); const end = t0 + seconds * 1000;
  const signal = AbortSignal.timeout(Math.max(1, Math.ceil(seconds * 1000)));
  let size = 50000000; let refused = 0;
  const worker = async () => {
    while (!signal.aborted && performance.now() < end) {
      try {
        const r= await fetch(`${BASE}/__down?bytes=${size}`, { cache: 'no-store', signal });
        // El servidor limita peticiones grandes repetidas (403/429): se reintenta con bloques menores
        if (!r.ok) { refused++; size = Math.max(1000000, Math.floor(size / 5)); await new Promise((res) => setTimeout(res, 300)); continue; }
        const reader = r.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (performance.now() >= end) { await reader.cancel(); break; }
        }
      } catch { if (signal.aborted || performance.now() >= end) break; await new Promise((r) => setTimeout(r, 200)); }
    }
  };
  const tick = setInterval(() => onProgress && onProgress({ phase: 'download', mbps: (bytes * 8) / ((performance.now() - t0) / 1000) / 1e6, progress: Math.min(1, (performance.now() - t0) / (seconds * 1000)) }), 250);
  await Promise.all(Array.from({ length: streams }, worker));
  clearInterval(tick);
  if (bytes === 0) throw new Error(refused ? 'El servidor de medición rechazó la prueba (demasiadas pruebas seguidas). Espera unos minutos e inténtalo de nuevo.' : 'No se pudo medir la descarga. Revisa la conexión a internet.');
  return (bytes * 8) / ((performance.now() - t0) / 1000) / 1e6;
}

async function upload(seconds, streams, onProgress) {
  let bytes = 0; const t0 = performance.now(); const end = t0 + seconds * 1000;
  const chunk = new Uint8Array(4 * 1024 * 1024);
  const worker = async () => {
    while (performance.now() < end) {
      try {
        const response = await fetch(`${BASE}/__up`, {
          method: 'POST', body: chunk, cache: 'no-store',
          signal: AbortSignal.timeout(Math.max(1, Math.ceil(end - performance.now()))),
        });
        if (!response.ok) throw new Error('Subida rechazada');
        bytes += chunk.length;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  };
  const tick = setInterval(() => onProgress && onProgress({ phase: 'upload', mbps: (bytes * 8) / ((performance.now() - t0) / 1000) / 1e6, progress: Math.min(1, (performance.now() - t0) / (seconds * 1000)) }), 250);
  await Promise.all(Array.from({ length: streams }, worker));
  clearInterval(tick);
  if (!bytes) throw new Error("No se pudo medir la subida. Inténtalo más tarde.");
  return (bytes * 8) / ((performance.now() - t0) / 1000) / 1e6;
}

async function run(onProgress, { seconds = 8, uploadSeconds } = {}) {
  onProgress && onProgress({ phase: 'ping', progress: 0 });
  // Ping ICMP real a Cloudflare (la latencia HTTP incluye tiempo de servidor y exagera)
  let lat;
  try {
    const [r] = await require('./network').ping(['1.1.1.1'], 8);
    lat = r && r.avg != null ? { ping: Math.round(r.avg), jitter: (r.samples && r.samples.length < 2) || r.jitter == null ? null : Math.round(r.jitter) } : await latency();
  } catch { lat = await latency(); }
  const down = await download(seconds, 6, onProgress);
  const up = await upload(uploadSeconds || Math.max(5, seconds - 2), 4, onProgress);
  const res = { ping: lat.ping, jitter: lat.jitter, download: Math.round(down * 10) / 10, upload: Math.round(up * 10) / 10, at: Date.now(), server: 'Cloudflare' };
  onProgress && onProgress({ phase: 'done', progress: 1, result: res });
  return res;
}

module.exports = { run, latency };
