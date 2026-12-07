'use strict';
// Pruebas de la lógica de alertas, descartes, doble NAT, canales y puntaje (sin red):
//   node test/alerts-score.js
const assert = require('assert');
const advisor = require('../src/backend/advisor');
const dismissMod = require('../src/backend/dismiss');
const channelwatch = require('../src/backend/channelwatch');
const channels = require('../src/backend/channels');
const Monitor = require('../src/backend/monitor');
const Store = require('../src/backend/store');

let n = 0; const t = (name, fn) => { fn(); n++; console.log('✓', name); };

const base = {
  link: { rssi: -50, band: '5', security: 'WPA2' }, adapter: { type: 'wifi' },
  pings: { gateway: { avg: 3, jitter: 1, loss: 0 }, internet: { avg: 20, jitter: 2, loss: 0 } },
};

// ---------- Puntaje ----------
t('Puntaje: sin velocidad se reparte el peso entre las métricas disponibles', () => {
  const r = advisor.evaluate({ ...base, speedError: 'El servidor de medición rechazó la prueba' });
  assert.strictEqual(r.parts.speed, undefined);
  assert.strictEqual(r.notes.speed, 'El servidor de medición rechazó la prueba');
  assert.deepStrictEqual(r.metrics, { used: 3, total: 5 }); // señal, latencia, seguridad (sin escaneo no hay canal)
  const w = { signal: 0.28, latency: 0.25, security: 0.10 };
  const expected = Math.round((r.parts.signal * w.signal + r.parts.latency * w.latency + r.parts.security * w.security) / (w.signal + w.latency + w.security));
  assert.strictEqual(r.score, expected);
});

t('Puntaje: una velocidad en 0 cuenta como falla, no como 0 puntos', () => {
  const ok = advisor.evaluate({ ...base, speed: { download: 0, upload: 0 } });
  const none = advisor.evaluate({ ...base });
  assert.strictEqual(ok.score, none.score);
  assert.ok(ok.notes.speed);
});

t('Puntaje: con velocidad se usa y se compara con el plan', () => {
  const r = advisor.evaluate({ ...base, speed: { download: 510 }, planMbps: 600 });
  assert.strictEqual(r.parts.speed, 100); // 85 % del plan ya cuenta como 100
  assert.strictEqual(r.notes.speed, undefined);
  assert.strictEqual(r.metrics.used, 4);
  const half = advisor.evaluate({ ...base, speed: { download: 200 }, planMbps: 600 });
  assert.ok(half.recommendations.some((x) => x.id === 'slow-speed'));
});

t('Puntaje: sin ninguna métrica no inventa un número', () => {
  const r = advisor.evaluate({ adapter: { type: 'wifi' } });
  assert.strictEqual(r.score, null);
  assert.strictEqual(r.metrics.used, 0);
});

t('Recomendaciones: todas llevan clave y huella estables', () => {
  const a = advisor.evaluate({ ...base, link: { rssi: -80, band: '2.4', security: 'WPA' } });
  const b = advisor.evaluate({ ...base, link: { rssi: -80, band: '2.4', security: 'WPA' } });
  for (const r of a.recommendations) { assert.ok(r.key); assert.notStrictEqual(r.sig, undefined); }
  assert.deepStrictEqual(a.recommendations.map((r) => `${r.key}|${r.sig}`), b.recommendations.map((r) => `${r.key}|${r.sig}`));
});

// ---------- Doble NAT ----------
const telmex = { isp: { ip: '192.168.1.254', vendor: { id: 'huawei' }, model: 'HG8141X7b-50', telmex: true }, main: { ip: '192.168.68.1' } };
const trace = { doubleNat: true, upstreamModem: '192.168.1.254' };
const natRec = (r) => r.recommendations.find((x) => x.id === 'double-nat');

t('Doble NAT mitigado: informativo, en verde y sin pendientes', () => {
  const r = advisor.evaluate({ ...base, trace, router: telmex, nat: { status: 'mitigated', method: 'external' } });
  const d = natRec(r);
  assert.strictEqual(d.title, 'Doble NAT mitigado (DMZ/UPnP)');
  assert.strictEqual(d.severity, 'ok');
  assert.ok(!r.recommendations.some((x) => x.severity === 'high' || x.severity === 'medium'));
  assert.ok(r.recommendations.some((x) => x.id === 'all-good'));
});

t('Doble NAT sin mitigar: prioridad media', () => {
  const d = natRec(advisor.evaluate({ ...base, trace, router: telmex, nat: { status: 'unmitigated' } }));
  assert.strictEqual(d.title, 'Doble NAT (sin mitigar)');
  assert.strictEqual(d.severity, 'medium');
});

t('Telmex/Huawei: recomienda DMZ y no el modo bridge', () => {
  const d = natRec(advisor.evaluate({ ...base, trace, router: telmex, nat: { status: 'unmitigated' } }));
  assert.match(d.detail, /DMZ/);
  assert.match(d.detail, /no puede activar el modo puente/);
  assert.doesNotMatch(d.detail, /Lo ideal es poner el módem del proveedor en modo puente/);
  assert.match(d.detail, /HG8141X7b-50/);
});

t('Otro módem: sí sugiere bridge', () => {
  const d = natRec(advisor.evaluate({ ...base, trace, router: { isp: { ip: '192.168.0.1', vendor: { id: 'generic' } }, main: { ip: '192.168.1.1' } }, nat: { status: 'unmitigated' } }));
  assert.match(d.detail, /modo puente \(bridge\)/);
});

t('Doble NAT sin comprobar: baja prioridad y explica el motivo', () => {
  const d = natRec(advisor.evaluate({ ...base, trace, router: telmex, nat: { status: 'unknown', reason: 'Tu router no tiene UPnP activo' } }));
  assert.strictEqual(d.severity, 'low');
  assert.match(d.detail, /UPnP/);
  assert.strictEqual(d.action.type, 'nat');
});

// ---------- Descartes ----------
t('Descartar: oculta mientras la condición sea la misma', () => {
  const d = { x: { sig: 'a', severity: 'medium' } };
  const r = dismissMod.apply([{ key: 'x', sig: 'a', severity: 'medium' }, { key: 'y', sig: '', severity: 'low' }], d);
  assert.deepStrictEqual(r.visible.map((i) => i.key), ['y']);
  assert.deepStrictEqual(r.hidden.map((i) => i.key), ['x']);
});

t('Descartar: reaparece si la condición cambia o empeora, no si mejora', () => {
  const d = { x: { sig: 'a', severity: 'medium' } };
  assert.strictEqual(dismissMod.apply([{ key: 'x', sig: 'b', severity: 'medium' }], d).visible.length, 1); // cambió
  assert.strictEqual(dismissMod.apply([{ key: 'x', sig: 'a', severity: 'high' }], d).visible.length, 1); // empeoró
  assert.strictEqual(dismissMod.apply([{ key: 'x', sig: 'a', severity: 'low' }], d).visible.length, 0); // mejoró
  assert.deepStrictEqual(dismissMod.apply([{ key: 'x', sig: 'b', severity: 'medium' }], d).stale, ['x']);
});

t('Descartar: persiste en el almacén, se olvida al cambiar y se puede restaurar', () => {
  const store = Store.memory();
  const d = dismissMod.create(store);
  d.dismiss({ key: 'chan-fix-2.4', sig: '11', severity: 'medium', title: 'Fija el canal de 2.4 GHz en 11' });
  assert.strictEqual(d.list().length, 1);
  assert.ok(dismissMod.create(store).isSuppressed({ key: 'chan-fix-2.4', sig: '11', severity: 'medium' })); // otra "sesión"
  const r = d.filter([{ key: 'chan-fix-2.4', sig: '6', severity: 'medium' }]);
  assert.strictEqual(r.visible.length, 1);
  assert.strictEqual(d.list().length, 0); // el descarte viejo se olvida
  d.dismiss({ key: 'k', sig: '', severity: 'low' }); d.restore('k');
  assert.strictEqual(d.list().length, 0);
});

// ---------- Canales ----------
const own24 = (ch, extra = []) => ({ interfaces: [{ connected: true, ssid: 'Casa', bssid: '3c:64:cf:00:10:c3' }], networks: [
  { ssid: 'Casa', bssid: '3c:64:cf:00:10:c2', band: '2.4', channel: ch, frequency: 2407 + ch * 5, width: 20, rssi: -45 },
  { ssid: 'Vecino1', bssid: 'aa:aa:aa:aa:aa:01', band: '2.4', channel: 1, frequency: 2412, width: 20, rssi: -50 },
  { ssid: 'Vecino2', bssid: 'aa:aa:aa:aa:aa:02', band: '2.4', channel: 6, frequency: 2437, width: 20, rssi: -52 },
  ...extra,
] });
const hist = (chs, id = '00:10:c2', now = Date.now()) => chs.map((ch, i) => ({ t: now - (chs.length - i) * 600e3, own: { '2.4': [[id, ch, 20]] } }));

t('Canal en Auto: más de 2 cambios en 24 h generan "Fija el canal"', () => {
  const a = channels.analyze(own24(11));
  const f = channelwatch.evaluate(hist([1, 6, 11, 6, 11]), a);
  const fix = f.find((x) => x.key === 'chan-fix-2.4');
  assert.ok(fix);
  assert.strictEqual(fix.title, `Fija el canal de 2.4 GHz en ${a.bands['2.4'].best.channel}`);
  assert.match(fix.detail, /cambió 4 veces/);
});

t('Canal estable en 1/6/11: sin alerta; 2 cambios todavía no alertan', () => {
  const a = channels.analyze(own24(11));
  assert.strictEqual(channelwatch.evaluate(hist([11, 11, 11]), a).length, 0);
  assert.strictEqual(channelwatch.evaluate(hist([6, 11, 6]), a).length, 0);
});

t('Canal fuera de 1/6/11: alerta con el mejor canal del escaneo', () => {
  const a = channels.analyze(own24(4));
  const fix = channelwatch.evaluate([], a).find((x) => x.key === 'chan-fix-2.4');
  assert.ok(fix);
  assert.strictEqual(fix.action.channel, 11); // 1 y 6 ocupados por vecinos fuertes
  assert.match(fix.detail, /canal 4/);
});

t('Cambiar de nodo (otro BSSID) no cuenta como cambio de canal', () => {
  const now = Date.now();
  const h = [1, 6, 1, 6, 1].map((ch, i) => ({ t: now - (5 - i) * 600e3, own: { '2.4': [[ch === 1 ? 'aa:00:01' : 'bb:00:02', ch, 20]] } }));
  assert.strictEqual(channelwatch.channelChanges(h, '2.4', { now }).changes, 0);
});

t('Cambios de hace más de 24 h no cuentan', () => {
  const now = Date.now();
  const old = [1, 6, 11, 6].map((ch, i) => ({ t: now - 30 * 3600e3 + i * 60e3, own: { '2.4': [['00:10:c2', ch, 20]] } }));
  assert.strictEqual(channelwatch.channelChanges(old, '2.4', { now }).changes, 0);
});

t('5 GHz a 160 MHz con 2 nodos en el mismo canal: sugiere 80 MHz', () => {
  const scan = { interfaces: [{ connected: true, ssid: 'Casa', bssid: '3c:64:cf:00:10:c3' }], networks: [
    { ssid: 'Casa', bssid: '3c:64:cf:00:10:c3', band: '5', channel: 48, frequency: 5240, width: 160, centerSeg: 50, rssi: -37 },
    { ssid: 'Casa', bssid: '3c:64:cf:00:20:67', band: '5', channel: 48, frequency: 5240, width: 160, centerSeg: 50, rssi: -50 },
  ] };
  const f = channelwatch.evaluate([], channels.analyze(scan));
  const w = f.find((x) => x.key === 'chan-width-5');
  assert.ok(w); assert.strictEqual(w.action.width, 80);
  // Un solo nodo: no aplica
  const one = { ...scan, networks: [scan.networks[0]] };
  assert.ok(!channelwatch.evaluate([], channels.analyze(one)).some((x) => x.key === 'chan-width-5'));
});

t('Asesor: "Fija el canal" sustituye al aviso de canal solapado', () => {
  const a = channels.analyze(own24(4));
  const r = advisor.evaluate({ ...base, analysis: a, channelFindings: channelwatch.evaluate([], a) });
  assert.ok(r.recommendations.some((x) => x.key === 'chan-fix-2.4'));
  assert.ok(!r.recommendations.some((x) => x.key === 'warn-2.4-overlap' || x.key === 'channel-2.4'));
});

t('Muestra de canales para el historial', () => {
  const s = channelwatch.sample(channels.analyze(own24(6)));
  assert.deepStrictEqual(s['2.4'], [['00:10:c2', 6, 20]]);
});

// ---------- Alertas del monitoreo ----------
t('Monitoreo: alerta de condición una sola vez, otra si cambia, nada si está descartada', () => {
  const store = Store.memory(); const sent = [];
  const dismiss = dismissMod.create(store);
  const m = Monitor.create({ store, notify: (title) => sent.push(title), dismiss });
  const f = (ch) => [{ key: 'chan-fix-2.4', sig: `${ch}||overlap`, severity: 'medium', title: `Fija el canal de 2.4 GHz en ${ch}`, detail: 'x' }];
  m.conditions(f(11), 'chan-'); m.conditions(f(11), 'chan-');
  assert.strictEqual(sent.length, 1);
  m.conditions(f(6), 'chan-');
  assert.strictEqual(sent.length, 2);
  assert.strictEqual(store.get('alerts').filter((a) => a.key === 'chan-fix-2.4').length, 1); // sustituye a la anterior
  dismiss.dismiss({ key: 'chan-fix-2.4', sig: '1||overlap', severity: 'warn' });
  m.conditions(f(1), 'chan-');
  assert.strictEqual(sent.length, 2); // descartada: no avisa
  m.conditions([], 'chan-');
  assert.deepStrictEqual(store.get('conditions'), {}); // la condición desapareció
});

t('Monitoreo: alerta descartada vuelve si empeora', () => {
  const store = Store.memory(); const sent = [];
  const dismiss = dismissMod.create(store);
  const m = Monitor.create({ store, notify: (title) => sent.push(title), dismiss });
  dismiss.dismiss({ key: 'lat', sig: 'leve', severity: 'warn' });
  assert.strictEqual(m.alert('lat', 'Tu WiFi está inestable', '...', 'warn', { sig: 'leve' }), null);
  assert.ok(m.alert('lat', 'Tu WiFi está inestable', '...', 'bad', { sig: 'grave' }));
  assert.strictEqual(sent.length, 1);
});

console.log(`\n${n} pruebas OK`);
