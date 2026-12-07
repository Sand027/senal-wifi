'use strict';
// Asistente universal: se ejecuta DENTRO de la página web del módem (en cada marco/iframe)
// después de que el usuario inicia sesión. Detecta los campos de canal, ancho de banda y
// contraseña WiFi por su contenido (no por la marca), los resalta y puede pre-llenarlos.
// Nunca pulsa "Guardar": el usuario revisa y confirma en su módem.

function pageScript(action, payload) {
  /* eslint-disable no-undef */
  return `(() => {
  const ACTION = ${JSON.stringify(action)};
  const P = ${JSON.stringify(payload || {})};
  const doc = document;
  const nums = (sel) => [...sel.options].map(o => parseInt((o.value || o.text).replace(/[^0-9]/g, ''), 10)).filter(n => !isNaN(n));
  const label = (el) => {
    const id = el.id && doc.querySelector('label[for="' + el.id + '"]');
    const row = el.closest('tr, li, .row, .form-group, div');
    return ((id && id.textContent) || '') + ' ' + (el.name || '') + ' ' + (el.id || '') + ' ' + ((row && row.textContent) || '').slice(0, 160);
  };
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const found = { channel24: [], channel5: [], width: [], password: [] };
  for (const s of doc.querySelectorAll('select')) {
    if (!visible(s)) continue;
    const n = nums(s); const txt = [...s.options].map(o => o.text).join(' ');
    const lbl = label(s).toLowerCase();
    if (/mhz/i.test(txt) && /20/.test(txt) && /40/.test(txt)) { found.width.push(s); continue; }
    if (n.includes(1) && n.includes(6) && n.includes(11) && !n.some(x => x > 14 && x < 30)) found.channel24.push(s);
    else if (n.includes(36) && (n.includes(149) || n.includes(48))) found.channel5.push(s);
    else if (/canal|channel/.test(lbl) && n.length > 3) (n.some(x => x > 14) ? found.channel5 : found.channel24).push(s);
  }
  const loginForm = !!doc.querySelector('input[type=password]') && !!doc.querySelector('input[name*=user i], input[id*=user i], input[name*=login i]');
  for (const i of doc.querySelectorAll('input')) {
    if (!visible(i) || i.readOnly || i.disabled) continue;
    const meta = ((i.name || '') + ' ' + (i.id || '') + ' ' + label(i)).toLowerCase();
    const isPwd = i.type === 'password' || /psk|passphrase|wpakey|wpa_key|pre.?shared|clave|contrase|key/.test(meta);
    if (isPwd && !/user|usuario|admin|login|old|actual/.test(meta) && !(loginForm && /pass/.test(meta) && !/wpa|wlan|wifi|psk|key/.test(meta))) found.password.push(i);
  }
  const mark = (el, text, color) => {
    el.style.outline = '3px solid ' + color; el.style.outlineOffset = '2px'; el.style.boxShadow = '0 0 0 6px ' + color + '33';
    const id = 'senal-tip-' + Math.random().toString(36).slice(2);
    const tip = doc.createElement('span'); tip.id = id; tip.className = 'senal-tip';
    tip.textContent = text;
    tip.style.cssText = 'display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;font:600 12px Segoe UI,Arial;color:#fff;background:' + color + ';vertical-align:middle;';
    el.insertAdjacentElement('afterend', tip);
  };
  const firstInt = (t) => { const m = /\\d+/.exec(t || ''); return m ? Number(m[0]) : NaN; };
  const setSelect = (s, value, isWidth) => {
    const v = Number(value); const opts = [...s.options];
    // 1) texto visible exacto ("11", "20 MHz", "20MHz"); 2) número en el texto sin rangos ("Canal 11"); 3) valor interno
    const opt = opts.find(o => o.text.replace(/\\s+/g, '').toLowerCase() === (isWidth ? v + 'mhz' : String(v)))
      || opts.find(o => !/[\\/-]/.test(o.text) && firstInt(o.text) === v && (!isWidth || /mhz/i.test(o.text)))
      || (!isWidth ? opts.find(o => firstInt(o.value) === v) : null);
    if (!opt) return false;
    s.value = opt.value; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const setInput = (i, value) => {
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    proto.set.call(i, value);
    i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true }));
  };
  doc.querySelectorAll('.senal-tip').forEach(t => t.remove());
  const res = { url: location.href, channel24: found.channel24.length, channel5: found.channel5.length, width: found.width.length, password: found.password.length, applied: [] };
  if (ACTION === 'highlight' || ACTION === 'apply') {
    found.channel24.forEach(s => mark(s, P.ch24 ? 'Recomendado: ' + P.ch24 : 'Canal 2.4 GHz', '#1f6feb'));
    found.channel5.forEach(s => mark(s, P.ch5 ? 'Recomendado: ' + P.ch5 : 'Canal 5 GHz', '#1f6feb'));
    found.width.forEach(s => mark(s, 'Ancho de banda', '#9a6700'));
    found.password.forEach(i => mark(i, 'Contraseña WiFi', '#cf222e'));
  }
  if (ACTION === 'apply') {
    if (P.ch24) found.channel24.forEach(s => setSelect(s, P.ch24) && res.applied.push('Canal 2.4 GHz → ' + P.ch24));
    if (P.ch5) found.channel5.forEach(s => setSelect(s, P.ch5) && res.applied.push('Canal 5 GHz → ' + P.ch5));
    if (P.width24 && found.width.length && found.channel24.length && !found.channel5.length) found.width.forEach(s => setSelect(s, P.width24, true) &&res.applied.push('Ancho 2.4 GHz → ' + P.width24 + ' MHz'));
    if (P.password && found.password.length) {
      found.password.forEach(i => setInput(i, P.password));
      res.applied.push('Contraseña WiFi escrita en ' + found.password.length + ' campo(s)');
    }
    const save = [...doc.querySelectorAll('button, input[type=button], input[type=submit], a')].find(b => /^(guardar|aplicar|save|apply|submit)$/i.test((b.value || b.textContent || '').trim()));
    if (save && res.applied.length) { save.style.outline = '3px solid #1a7f37'; save.style.outlineOffset = '3px'; res.saveButton = true; }
  }
  return res;
})()`;
}

module.exports = { pageScript };
