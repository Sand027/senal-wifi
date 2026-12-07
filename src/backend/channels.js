'use strict';
// Análisis de ocupación del espectro y recomendación de canal.
// Modelo: cada red ocupa un rango de frecuencias (según canal, ancho y canal secundario).
// La interferencia sobre un canal candidato es la suma de la potencia (mW) de cada red
// vecina multiplicada por la fracción de solapamiento y por su carga (si el AP la anuncia).

const CH24 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const CH24_RECOMMENDED = [1, 6, 11];
// Bloques de 80 MHz en 5 GHz (canal primario posible -> centro del bloque)
const BLOCKS5 = [
  { chans: [36, 40, 44, 48], center: 42, dfs: false },
  { chans: [52, 56, 60, 64], center: 58, dfs: true },
  { chans: [100, 104, 108, 112], center: 106, dfs: true },
  { chans: [116, 120, 124, 128], center: 122, dfs: true },
  { chans: [132, 136, 140, 144], center: 138, dfs: true },
  { chans: [149, 153, 157, 161], center: 155, dfs: false },
];
const CH5_EXTRA = [165];

const chToMhz = (ch) => (ch === 14 ? 2484 : ch <= 14 ? 2407 + ch * 5 : 5000 + ch * 5);
const isDfs = (ch) => ch >= 52 && ch <= 144;

/** Rango [lo, hi] en MHz que ocupa una red. */
function occupiedRange(net) {
  const width = net.width || 20;
  let center = net.frequency || chToMhz(net.channel);
  if (net.band === '2.4') {
    if (width >= 40 && net.htSecondary) center += net.htSecondary === 'arriba' ? 10 : -10;
    // En 2.4 GHz una señal de 20 MHz realmente esparce ~22 MHz
    const w = width >= 40 ? 40 : 22;
    return [center - w / 2, center + w / 2];
  }
  if (width >= 80 && net.centerSeg) center = chToMhz(net.centerSeg);
  else if (width === 40 && net.htSecondary) center += net.htSecondary === 'arriba' ? 10 : -10;
  return [center - width / 2, center + width / 2];
}

function overlap(a, b) {
  const lo = Math.max(a[0], b[0]);
  const hi = Math.min(a[1], b[1]);
  return Math.max(0, hi - lo);
}

const dbmToMw = (dbm) => Math.pow(10, dbm / 10);
const mwToDbm = (mw) => (mw <= 0 ? -100 : 10 * Math.log10(mw));

/** Convierte nivel de interferencia (dBm agregado) a una calificación 0-100. */
function interferenceScore(dbm) {
  // -92 dBm o menos = espectro limpio (100). -45 dBm = saturado (0).
  const s = ((-45 - dbm) / (-45 - -92)) * 100;
  return Math.round(Math.max(0, Math.min(100, s)));
}

/** Decide qué BSSID pertenecen a la red propia (incluye nodos mesh / backhaul ocultos). */
function markOwn(networks, connected) {
  const ownSsid = connected && connected.ssid;
  const mids = new Set();
  for (const n of networks) {
    if (ownSsid && n.ssid === ownSsid) mids.add(n.bssid.split(':').slice(1, 5).join(':'));
  }
  if (connected && connected.bssid) mids.add(connected.bssid.split(':').slice(1, 5).join(':'));
  return networks.map((n) => {
    const mid = n.bssid.split(':').slice(1, 5).join(':');
    const own = (ownSsid && n.ssid === ownSsid) || (!n.ssid && mids.has(mid));
    return { ...n, own: !!own, hidden: !n.ssid };
  });
}

function candidateRange(band, ch, width) {
  const f = chToMhz(ch);
  if (band === '2.4') return [f - 11, f + 11];
  if (width >= 80) {
    const blk = BLOCKS5.find((b) => b.chans.includes(ch));
    if (blk) { const c = chToMhz(blk.center); return [c - 40, c + 40]; }
  }
  return [f - 10, f + 10];
}

function evaluate(band, networks, { width } = {}) {
  const others = networks.filter((n) => n.band === band && !n.own);
  const candW = band === '2.4' ? 20 : (width || 80);
  // El canal 165 solo admite 20 MHz: no sirve si la red usa 40/80 MHz
  const chans = band === '2.4' ? CH24 : [...BLOCKS5.flatMap((b) => b.chans), ...(candW <= 20 ? CH5_EXTRA : [])];
  return chans.map((ch) => {
    const range = candidateRange(band, ch, candW);
    const span = range[1] - range[0];
    let mw = 0; let count = 0; let cochannel = 0; const contributors = [];
    for (const n of others) {
      const ov = overlap(range, occupiedRange(n));
      if (ov <= 0) continue;
      const frac = ov / span;
      const load = n.utilization != null ? 0.6 + n.utilization / 100 : 1; // AP más ocupado = más interferencia
      // Las redes en el mismo canal primario comparten turno (CSMA); las solapadas parcialmente
      // generan ruido que no se puede coordinar, por eso pesan más.
      const sameCh = n.channel === ch;
      const penalty = band === '2.4' && !sameCh ? 1.6 : 1;
      mw += dbmToMw(n.rssi) * frac * load * penalty;
      count++; if (sameCh) cochannel++;
      contributors.push({ ssid: n.ssid || '(oculta)', rssi: n.rssi, channel: n.channel, width: n.width });
    }
    const dbm = mwToDbm(mw);
    let score = interferenceScore(dbm);
    const dfs = band === '5' && isDfs(ch);
    // En 2.4 GHz solo 1, 6 y 11 no se solapan entre sí: se favorecen ligeramente.
    if (band === '2.4' && !CH24_RECOMMENDED.includes(ch)) score = Math.max(0, score - 8);
    contributors.sort((a, b) => b.rssi - a.rssi);
    return { channel: ch, score, interferenceDbm: Math.round(dbm), networks: count, cochannel, dfs, contributors: contributors.slice(0, 6) };
  });
}

function pickBest(list, band, { allowDfs = false } = {}) {
  const pool = list.filter((c) => (band === '2.4' ? CH24_RECOMMENDED.includes(c.channel) : (allowDfs || !c.dfs)));
  return [...pool].sort((a, b) => b.score - a.score || a.networks - b.networks)[0];
}

function verdict(score) {
  if (score >= 80) return 'Excelente';
  if (score >= 60) return 'Bueno';
  if (score >= 40) return 'Regular';
  return 'Saturado';
}

/**
 * Analiza el resultado del escaneo.
 * @param {object} scan resultado de wifi.scan()
 */
function analyze(scan, opts = {}) {
  const connected = (scan.interfaces || []).find((i) => i.connected) || null;
  const networks = markOwn(scan.networks || [], connected);
  const bands = {};
  for (const band of ['2.4', '5']) {
    const ownAps = networks.filter((n) => n.band === band && n.own && !n.hidden);
    const strongestOwn = [...ownAps].sort((a, b) => b.rssi - a.rssi)[0] || null;
    const ownWidth = strongestOwn ? strongestOwn.width : (band === '2.4' ? 20 : 80);
    const list = evaluate(band, networks, { width: band === '5' ? Math.min(80, ownWidth || 80) : 20 });
    const best = pickBest(list, band, opts);
    const bestDfs = band === '5' ? pickBest(list, band, { allowDfs: true }) : null;
    const current = strongestOwn ? list.find((c) => c.channel === strongestOwn.channel) || null : null;
    const gain = current && best ? best.score - current.score : 0;
    const tips = [];
    if (strongestOwn) {
      const chs = [...new Set(ownAps.map((n) => n.channel))];
      if (chs.length > 1)
        tips.push({ level: 'info', text: `Tu red tiene varios puntos de acceso en ${band} GHz (canales ${chs.join(', ')}). Es normal en mesh o con repetidores; el análisis usa el que tienes más cerca.` });
      if (band === '2.4' && strongestOwn.width >= 40 && networks.filter((n) => n.band === '2.4' && !n.own).length >= 4)
        tips.push({ level: 'warn', kind: 'width', title: 'Reduce el ancho de canal de 2.4 GHz a 20 MHz', text: 'Tu red de 2.4 GHz usa 40 MHz en una zona con muchas redes. Cambiar a 20 MHz reduce interferencias y suele ser más estable.' });
      if (band === '2.4' && !CH24_RECOMMENDED.includes(strongestOwn.channel))
        tips.push({ level: 'warn', kind: 'overlap', title: 'Canal de 2.4 GHz solapado', text: `El canal ${strongestOwn.channel} se encima con dos canales vecinos. En 2.4 GHz usa solo 1, 6 u 11.` });
      if (band === '5' && strongestOwn.width >= 160 && list.filter((c) => c.networks > 0).length > 4)
        tips.push({ level: 'info', text: '160 MHz da más velocidad, pero choca con más redes vecinas. Si notas cortes, prueba 80 MHz.' });
      if (current && best && gain >= 10 && best.channel !== strongestOwn.channel)
        tips.push({ level: 'action', text: `Cambia del canal ${strongestOwn.channel} al ${best.channel}: la calidad del espectro mejora de ${current.score} a ${best.score}/100.`, channel: best.channel });
      else if (current)
        tips.push({ level: 'ok', text: `El canal ${strongestOwn.channel} es una buena elección ahora mismo.` });
    }
    if (band === '5' && bestDfs && best && bestDfs.channel !== best.channel && bestDfs.score - best.score >= 15)
      tips.push({ level: 'info', text: `El canal ${bestDfs.channel} (DFS) está más libre. Los canales DFS pueden cambiar solos si se detecta un radar; no todos los módems los permiten.` });
    bands[band] = {
      band,
      channels: list,
      best: best || null,
      bestDfs,
      current,
      own: strongestOwn,
      ownWidth,
      neighbors: networks.filter((n) => n.band === band && !n.own).length,
      ownChannels: [...new Set(ownAps.map((n) => n.channel))],
      ownAps: ownAps.map((n) => ({ bssid: n.bssid, channel: n.channel, width: n.width, rssi: n.rssi })),
      quality: current ? current.score : null,
      verdict: current ? verdict(current.score) : null,
      tips,
    };
  }
  return { connected, networks, bands, at: scan.at };
}

module.exports = { analyze, occupiedRange, chToMhz, verdict, CH24_RECOMMENDED, BLOCKS5 };
