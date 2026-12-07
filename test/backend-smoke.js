'use strict';
// Pruebas del motor (sin red): node test/backend-smoke.js
const assert = require('assert');
const channels = require('../src/backend/channels');
const advisor = require('../src/backend/advisor');
const { hostsOf } = require('../src/backend/devices');
const oui = require('../src/backend/oui');
const vendors = require('../src/backend/router/vendors');

let n = 0; const t = (name, fn) => { fn(); n++; console.log('✓', name); };
const net = (o) => ({ ssid: 'Vecino', bssid: `aa:bb:cc:${String(n).padStart(2, '0')}:${Math.random().toString(16).slice(2, 4)}:01`, band: '2.4', width: 20, rssi: -60, ...o });

t('2.4 GHz: recomienda el canal libre entre 1/6/11', () => {
  const scan = { interfaces: [{ connected: true, ssid: 'Casa', bssid: '11:22:33:44:55:66' }], networks: [
    { ssid: 'Casa', bssid: '11:22:33:44:55:66', band: '2.4', channel: 1, frequency: 2412, width: 20, rssi: -45 },
    net({ channel: 1, frequency: 2412, rssi: -50 }), net({ channel: 1, frequency: 2412, rssi: -55 }),
    net({ channel: 6, frequency: 2437, rssi: -52 }), net({ channel: 11, frequency: 2462, rssi: -88 }),
  ] };
  const a = channels.analyze(scan);
  assert.strictEqual(a.bands['2.4'].best.channel, 11);
  assert.ok(a.bands['2.4'].tips.some((x) => x.level === 'action' && x.channel === 11));
});

t('Detecta nodos mesh/backhaul ocultos como red propia', () => {
  const scan = { interfaces: [{ connected: true, ssid: 'Casa', bssid: '3c:64:cf:00:10:c3' }], networks: [
    { ssid: 'Casa', bssid: '3c:64:cf:00:10:c2', band: '2.4', channel: 3, width: 20, rssi: -40 },
    { ssid: '', bssid: '42:64:cf:00:10:c2', band: '2.4', channel: 3, width: 20, rssi: -40 },
  ] };
  const a = channels.analyze(scan);
  assert.ok(a.networks.every((x) => x.own));
});

t('5 GHz: una red de 160 MHz ocupa los canales 36-64', () => {
  const [lo, hi] = channels.occupiedRange({ band: '5', channel: 44, frequency: 5220, width: 160, centerSeg: 50 });
  assert.deepStrictEqual([lo, hi], [5170, 5330]);
});

t('5 GHz: sin DFS por defecto, 165 excluido con 80 MHz', () => {
  const scan = { interfaces: [{ connected: true, ssid: 'Casa', bssid: '11:22:33:44:55:66' }], networks: [
    { ssid: 'Casa', bssid: '11:22:33:44:55:66', band: '5', channel: 36, frequency: 5180, width: 80, centerSeg: 42, rssi: -45 },
    net({ band: '5', channel: 149, frequency: 5745, width: 80, centerSeg: 155, rssi: -50 }),
  ] };
  const a = channels.analyze(scan);
  assert.ok(!a.bands['5'].best.dfs);
  assert.ok(!a.bands['5'].channels.some((c) => c.channel === 165));
});

t('Subred /22 genera 1022 equipos y /16 se limita', () => {
  assert.strictEqual(hostsOf('192.168.68.65', 22).length, 1022);
  assert.strictEqual(hostsOf('10.0.5.3', 16).length, 1022);
  assert.strictEqual(hostsOf('192.168.1.10', 24).length, 254);
});

t('MAC privada y fabricante', () => {
  assert.ok(oui.isRandomized('ce:44:31:42:df:2e'));
  assert.ok(!oui.isRandomized('3c:64:cf:00:20:64'));
  assert.match(oui.vendor('3c:64:cf:00:20:64') || '', /TP-Link/i);
});

t('Identifica marcas de módem', () => {
  assert.strictEqual(vendors.identify({ body: '<script src="../resource/common/RndSecurityFormat.js">' }).id, 'huawei');
  assert.strictEqual(vendors.identify({ upnp: { manufacturer: 'TP-LINK', modelName: 'X50', friendlyName: 'X50' } }).id, 'deco');
  assert.strictEqual(vendors.identify({ body: 'nada' }).id, 'generic');
});

t('Asesor: señal débil y doble NAT generan recomendaciones', () => {
  const r = advisor.evaluate({ link: { rssi: -80, band: '2.4', security: 'WPA2' }, adapter: { type: 'wifi' }, pings: { gateway: { avg: 4, jitter: 1, loss: 0 }, internet: { avg: 25, jitter: 2, loss: 0 } }, trace: { doubleNat: true, upstreamModem: '192.168.1.254' } });
  assert.ok(r.recommendations.some((x) => x.id === 'weak-signal'));
  assert.ok(r.recommendations.some((x) => x.id === 'double-nat'));
  assert.ok(r.score > 0 && r.score < 100);
});

console.log(`\n${n} pruebas OK`);
