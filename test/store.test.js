'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { create } = require('../src/backend/store');

test('Conserva los datos existentes y publica el JSON completo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'senal-prueba-'));
  const file = join(dir, 'senal-data.json');
  try {
    writeFileSync(file, JSON.stringify({ speedHistory: [{ at: 100, download: 42 }] }));
    const store = create(dir);
    store.set('settings', { theme: 'dark' });
    store.flush();
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
      speedHistory: [{ at: 100, download: 42 }], settings: { theme: 'dark' },
    });
    assert.deepEqual(readdirSync(dir), ['senal-data.json']);
    writeFileSync(file, 'null');
    assert.deepEqual(create(dir).get('settings', { theme: 'system' }), { theme: 'system' });
  } finally {
    // mkdtempSync crea esta carpeta de prueba exclusiva.
    rmSync(dir, { recursive: true });
  }
});
