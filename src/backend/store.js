'use strict';
// Almacenamiento local en un JSON dentro de la carpeta de datos del usuario.
const fs = require('fs');
const path = require('path');

function create(dir, crypto) {
  const file = path.join(dir, 'senal-data.json');
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { data = {}; }
  let timer = null;
  const flush = () => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 1)); } catch { /* disco lleno o sin permiso */ } };
  const save = () => { clearTimeout(timer); timer = setTimeout(flush, 300); };
  return {
    get: (k, def) => (k in data ? data[k] : def),
    set: (k, v) => { data[k] = v; save(); },
    flush,
    /** Guarda un secreto cifrado con el almacén seguro de Windows (DPAPI vía Electron safeStorage). */
    setSecret(k, value) {
      if (!crypto || !crypto.isEncryptionAvailable()) return false;
      const secrets = data.secrets || {};
      secrets[k] = value == null ? undefined : crypto.encryptString(String(value)).toString('base64');
      data.secrets = secrets; save(); return true;
    },
    getSecret(k) {
      const v = (data.secrets || {})[k];
      if (!v || !crypto || !crypto.isEncryptionAvailable()) return null;
      try { return crypto.decryptString(Buffer.from(v, 'base64')); } catch { return null; }
    },
  };
}

/** Versión en memoria para pruebas. */
function memory() {
  const data = {};
  return { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; }, flush() {}, setSecret: () => false, getSecret: () => null };
}

module.exports = { create, memory };
