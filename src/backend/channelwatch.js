'use strict';
// Vigila los canales de tu propia red a lo largo del tiempo.
//  - 2.4 GHz: si el canal cambia solo (> 2 veces en 24 h) el router está en "Auto" y salta de canal;
//    si queda fuera de 1/6/11 se encima con sus vecinos. En ambos casos conviene fijarlo.
//  - 5 GHz: 160 MHz en una malla con enlace inalámbrico entre nodos resta alcance y estabilidad.
const { CH24_RECOMMENDED } = require('./channels');

const DAY = 24 * 3600e3;

/** Muestra compacta de los canales propios por banda: { '2.4': [[id, canal, ancho]], '5': [...] } */
function sample(analysis) {
  if (!analysis || !analysis.bands) return null;
  const out = {};
  for (const b of ['2.4', '5']) {
    const aps = (analysis.bands[b] && analysis.bands[b].ownAps) || [];
    if (aps.length) out[b] = aps.map((a) => [String(a.bssid).slice(-8), a.channel, a.width || null]);
  }
  return Object.keys(out).length ? out : null;
}

/** Mayor número de cambios de canal de un mismo punto de acceso en la ventana. */
function channelChanges(history, band, { now = Date.now(), windowMs = DAY } = {}) {
  const last = new Map(); const changes = new Map(); const seen = new Map();
  for (const p of history || []) {
    if (!p || p.t < now - windowMs || !p.own || !p.own[band]) continue;
    for (const [id, ch] of p.own[band]) {
      if (last.has(id) && last.get(id) !== ch) changes.set(id, (changes.get(id) || 0) + 1);
      last.set(id, ch);
      if (!seen.has(id)) seen.set(id, new Set());
      seen.get(id).add(ch);
    }
  }
  let max = 0; let channels = [];
  for (const [id, n] of changes) if (n > max) { max = n; channels = [...seen.get(id)]; }
  return { changes: max, channels };
}

/** Nodos de la malla en 5 GHz que comparten canal (requisito del enlace inalámbrico entre nodos). */
function meshWireless(analysis) {
  const nets = (analysis && analysis.networks) || [];
  const own5 = nets.filter((n) => n.own && n.band === '5');
  const node = (bssid) => String(bssid).split(':').slice(1, 5).join(':');
  const byChannel = new Map();
  for (const n of own5) { if (!byChannel.has(n.channel)) byChannel.set(n.channel, new Set()); byChannel.get(n.channel).add(node(n.bssid)); }
  const sharedNodes = Math.max(0, ...[...byChannel.values()].map((s) => s.size));
  const hiddenBackhaul = own5.some((n) => n.hidden);
  return { nodes: new Set(own5.map((n) => node(n.bssid))).size, sharedNodes, hiddenBackhaul, likely: sharedNodes >= 2 || (hiddenBackhaul && own5.length >= 2) };
}

/**
 * Hallazgos sobre los canales.
 * @returns {Array<{key, sig, severity, title, detail, action?}>}
 */
function evaluate(history, analysis, { now = Date.now() } = {}) {
  const out = [];
  if (!analysis || !analysis.bands) return out;
  const b24 = analysis.bands['2.4'];
  if (b24 && b24.own) {
    const cur = b24.own.channel;
    const best = b24.best ? b24.best.channel : null;
    const { changes, channels } = channelChanges(history, '2.4', { now });
    const outside = !CH24_RECOMMENDED.includes(cur);
    const target = best || [1, 6, 11].sort((a, c) => Math.abs(a - cur) - Math.abs(c - cur))[0];
    if (changes > 2 || outside) {
      const why = [];
      if (changes > 2) why.push(`En las últimas 24 h el canal de 2.4 GHz cambió ${changes} veces (${channels.sort((a, c) => a - c).join(', ')}): tu router está en "Auto" y salta de canal, lo que provoca microcortes.`);
      if (outside) why.push(`Ahora está en el canal ${cur}, que se encima con sus vecinos; en 2.4 GHz solo 1, 6 y 11 no se solapan.`);
      why.push(`Según el escaneo de redes vecinas, el ${target} es el más libre. Fíjalo de forma manual en tu router.`);
      out.push({
        key: 'chan-fix-2.4', sig: `${target}|${changes > 2 ? 'auto' : ''}|${outside ? 'overlap' : ''}`,
        severity: changes > 2 && outside ? 'high' : 'medium', icon: 'channel',
        title: `Fija el canal de 2.4 GHz en ${target}`, detail: why.join(' '),
        action: { type: 'channel', band: '2.4', channel: target },
        data: { current: cur, target, changes },
      });
    }
  }
  const b5 = analysis.bands['5'];
  if (b5 && b5.own && (b5.own.width || 0) >= 160) {
    const m = meshWireless(analysis);
    if (m.likely) out.push({
      key: 'chan-width-5', sig: '160', severity: 'medium', icon: 'channel',
      title: 'Usa 80 MHz en 5 GHz',
      detail: `Tu red de 5 GHz usa 160 MHz y hay ${Math.max(m.nodes, m.sharedNodes)} nodos de malla en el mismo canal, señal de que se enlazan por WiFi entre ellos. Con 160 MHz el enlace entre nodos pierde alcance y es más sensible a interferencias y radares (DFS). Con 80 MHz suele ser más estable y llega más lejos; si tus nodos están unidos por cable, puedes ignorar esto.`,
      action: { type: 'width', band: '5', width: 80 },
    });
  }
  return out;
}

module.exports = { sample, channelChanges, meshWireless, evaluate };
