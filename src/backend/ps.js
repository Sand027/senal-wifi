'use strict';
const { execFile } = require('child_process');
const path = require('path');

// En una app empaquetada los .ps1 quedan dentro de app.asar; PowerShell no puede leerlos ahí.
const scriptDir = __dirname.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');

function run(args, timeout = 60000) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...args],
      { windowsHide: true, timeout, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err && !stdout) return reject(new Error((stderr || err.message).trim()));
        resolve(stdout);
      });
  });
}

function parseJson(out) {
  const s = out.trim();
  const i = Math.min(...['{', '['].map((c) => { const k = s.indexOf(c); return k < 0 ? Infinity : k; }));
  return JSON.parse(i === Infinity ? s : s.slice(i));
}

/** Ejecuta un script .ps1 de esta carpeta y devuelve su salida JSON. */
async function script(name, params = [], timeout) {
  const out = await run(['-File', path.join(scriptDir, name), ...params], timeout);
  return parseJson(out);
}

/** Ejecuta un comando de PowerShell y devuelve su salida JSON. */
async function command(cmd, timeout) {
  const out = await run(['-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${cmd}`], timeout);
  if (!out.trim()) return null;
  return parseJson(out);
}

let cacheDir = '';
module.exports = { script, command, setCacheDir: (d) => { cacheDir = d; }, getCacheDir: () => cacheDir };
