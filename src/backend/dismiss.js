'use strict';
// Alertas y recomendaciones descartadas por el usuario.
// Cada elemento tiene: key (qué problema es), sig (huella de la condición) y severity.
// Un descarte oculta el elemento mientras la condición siga igual. Si cambia la huella
// (otro canal, otro estado) o empeora la gravedad, vuelve a mostrarse y el descarte se olvida.

const RANK = { ok: 0, info: 1, low: 1, medium: 2, warn: 2, high: 3, bad: 3 };
const rank = (s) => (s in RANK ? RANK[s] : 2);

/** ¿Sigue oculto este elemento con este descarte? */
function suppressed(item, d) {
  if (!d || !item) return false;
  if (String(item.sig ?? '') !== String(d.sig ?? '')) return false;
  return rank(item.severity) <= rank(d.severity);
}

/**
 * Separa visibles de ocultos.
 * @returns {{visible:any[], hidden:any[], stale:string[]}} stale = descartes cuya condición cambió
 */
function apply(items, dismissed = {}) {
  const visible = []; const hidden = []; const stale = [];
  for (const it of items || []) {
    const d = dismissed[it.key];
    if (suppressed(it, d)) hidden.push(it);
    else { visible.push(it); if (d) stale.push(it.key); }
  }
  return { visible, hidden, stale };
}

function create(store) {
  const get = () => store.get('dismissed') || {};
  const put = (d) => store.set('dismissed', d);
  return {
    all: get,
    list: () => Object.entries(get()).map(([key, v]) => ({ key, ...v })).sort((a, b) => b.at - a.at),
    dismiss(item) {
      if (!item || !item.key) throw new Error('Elemento sin clave');
      const d = get();
      d[item.key] = { sig: item.sig ?? '', severity: item.severity || 'medium', title: item.title || '', detail: item.detail || '', source: item.source || 'rec', at: Date.now() };
      put(d); return true;
    },
    restore(key) { const d = get(); delete d[key]; put(d); return true; },
    /** Filtra y olvida los descartes cuya condición cambió (así la alerta reaparece). */
    filter(items) {
      const d = get(); const r = apply(items, d);
      if (r.stale.length) { r.stale.forEach((k) => delete d[k]); put(d); }
      return r;
    },
    isSuppressed: (item) => suppressed(item, get()[item.key]),
  };
}

module.exports = { create, apply, suppressed, rank };
