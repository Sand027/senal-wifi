'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const monitor = require('../src/backend/monitor');
const network = require('../src/backend/network');
const wifi = require('../src/backend/wifi');
const { memory } = require('../src/backend/store');

test('Una muestra sin señal interrumpe la racha de señal débil', async t => {
  const store = memory();
  const rssi = [-79, -79, null, -79, -79, -79];
  t.mock.method(network, 'ping', async () => []);
  t.mock.method(wifi, 'snapshot', async () => {
    const value = rssi.shift();
    return { link: { connected: value != null, rssi: value } };
  });
  const m = monitor.create({ store, getAdapter: async () => null });
  for (let i = 0; i < 5; i++) await m.tick();
  assert.deepEqual(store.get('alerts', []), []);
  await m.tick();
  assert.equal(store.get('alerts')[0].key, 'weak');
});

test('Un destino exterior que sí responde evita un aviso de caída', async t => {
  const store = memory();
  let otherLoss = 0;
  t.mock.method(wifi, 'snapshot', async () => ({}));
  t.mock.method(network, 'ping', async targets => targets.map(target => ({
    target, loss: target === '1.1.1.1' ? 100 : otherLoss, avg: null,
  })));
  const m = monitor.create({ store, getAdapter: async () => null });
  await m.tick();
  assert.deepEqual(store.get('alerts', []), []);
  otherLoss = 100;
  await m.tick();
  assert.equal(store.get('alerts')[0].title, 'Sin respuesta por ping');
});
