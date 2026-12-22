'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const speed = require('../src/backend/speed');
const network = require('../src/backend/network');

function clock(t) {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  return ms => { now += ms; };
}

test('Jitter en orden temporal y mediana sin respuestas rechazadas', async t => {
  const advance = clock(t);
  const samples = [10, 90, 20, 0];
  t.mock.method(global, 'fetch', async () => {
    const ms = samples.shift();
    advance(ms);
    return { ok: ms > 0, arrayBuffer: async () => {} };
  });
  assert.deepEqual(await speed.latency(4), { ping: 20, jitter: 75 });
});

for (const status of [200, 429, 503]) {
  test('Medición con subida HTTP ' + status, async t => {
    const advance = clock(t);
    t.mock.method(network, 'ping', async () => [{ avg: 10, jitter: 1 }]);
    t.mock.method(global, 'fetch', async (_, options) => {
      if (options.method === 'POST') {
        advance(1000);
        return { ok: status === 200, status };
      }
      return { ok: true, body: { getReader: () => ({
        async read() { advance(1000); return { value: new Uint8Array(1000) }; }
      }) } };
    });
    const result = speed.run(null, { seconds: 1, uploadSeconds: 1 });
    if (status === 200) assert.equal((await result).upload, 33.6);
    else await assert.rejects(result, /subida/);
  });
}

test('Descarga detenida termina por el plazo aunque no llegue un bloque', async t => {
  t.mock.method(network, 'ping', async () => [{ avg: 10, jitter: 1 }]);
  let canceled = 0;
  t.mock.method(global, 'fetch', async (_, { signal }) => ({
    ok: true, body: { getReader: () => ({
      read: () => new Promise((_, reject) => {
        signal.addEventListener('abort', () => { canceled++; reject(signal.reason); }, { once: true });
      }),
    }) },
  }));
  // Mantiene vivo el proceso de prueba mientras espera la señal.
  const guard = setTimeout(() => {}, 500);
  try {
    await assert.rejects(speed.run(null, { seconds: 0.03 }), /no se pudo medir la descarga/i);
    assert.equal(canceled, 6);
  } finally { clearTimeout(guard); }
});
