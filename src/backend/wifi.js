'use strict';
const ps = require('./ps');
const channels = require('./channels');
const cacheArgs = () => (ps.getCacheDir() ? ['-CacheDir', ps.getCacheDir()] : []);

/** Escanea redes cercanas (fresh=true fuerza un escaneo nuevo, ~4 s). */
async function scan({ fresh = true } = {}) {
  const raw = await ps.script('wlan.ps1', [...(fresh ? [] : ['-NoScan']), ...cacheArgs()], 30000);
  if (!raw.ok) throw new Error(raw.error || 'No se pudo leer el adaptador WiFi');
  // Un mismo BSSID puede aparecer dos veces si hay varios adaptadores
  const seen = new Set();
  raw.networks = (raw.networks || []).filter((n) => (seen.has(n.bssid) ? false : seen.add(n.bssid)));
  if (raw.error === 'ACCESS_DENIED') {
    raw.warning = 'Windows bloqueó el escaneo. Activa: Configuración > Privacidad y seguridad > Ubicación > "Permitir que las aplicaciones de escritorio accedan a tu ubicación".';
  }
  return raw;
}

async function scanAndAnalyze(opts = {}) {
  const raw = await scan(opts);
  const analysis = channels.analyze(raw, opts);
  return { ...analysis, interfaces: raw.interfaces, warning: raw.warning || null };
}

/** Estado rápido de la conexión WiFi actual (sin escanear). */
async function status() {
  const raw = await ps.script('wlan.ps1', ['-NoScan', ...cacheArgs()], 20000);
  return linkFrom(raw);
}

/** Estado + análisis de canales con la lista de redes que Windows ya tiene (sin forzar escaneo, ~1 s). */
async function snapshot(opts = {}) {
  const raw = await ps.script('wlan.ps1', [...(opts.fresh ? [] : ['-NoScan']), ...cacheArgs()], 30000);
  const seen = new Set();
  raw.networks = (raw.networks || []).filter((n) => (seen.has(n.bssid) ? false : seen.add(n.bssid)));
  return { link: linkFrom(raw), analysis: raw.networks.length ? channels.analyze(raw, opts) : null };
}

function linkFrom(raw) {
  const c = (raw.interfaces || []).find((i) => i.connected) || null;
  if (!c) return { connected: false, adapters: raw.interfaces || [] };
  const own = (raw.networks || []).find((n) => n.bssid === c.bssid);
  return {
    connected: true,
    ssid: c.ssid,
    bssid: c.bssid,
    rssi: c.rssi,
    quality: c.quality,
    channel: c.channel,
    band: own ? own.band : c.channel > 14 ? '5' : '2.4',
    width: own ? own.width : null,
    phy: c.phy,
    rxRate: c.rxRate,
    txRate: c.txRate,
    security: own ? own.security : null,
    adapter: c.description,
  };
}

/** Traduce RSSI a una etiqueta comprensible. */
function signalLabel(rssi) {
  if (rssi == null) return { label: 'Sin datos', level: 0 };
  if (rssi >= -55) return { label: 'Excelente', level: 4 };
  if (rssi >= -65) return { label: 'Buena', level: 3 };
  if (rssi >= -72) return { label: 'Aceptable', level: 2 };
  if (rssi >= -80) return { label: 'Débil', level: 1 };
  return { label: 'Muy débil', level: 0 };
}

module.exports = { scan, scanAndAnalyze, status, snapshot, signalLabel };
