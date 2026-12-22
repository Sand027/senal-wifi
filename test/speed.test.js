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
