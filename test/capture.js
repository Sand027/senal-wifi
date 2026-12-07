'use strict';
// Recorre las pantallas de la app real y guarda capturas: electron . --capture=<carpeta>
const fs = require('fs');
const path = require('path');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(win, outDir, done) {
  fs.mkdirSync(outDir, { recursive: true });
  const js = (code) => win.webContents.executeJavaScript(code);
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) errors.push(msg); });
  const shot = async (name) => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(outDir, `${name}.png`), img.toPNG()); };
  const until = async (cond, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(cond)) return true; await wait(500); } return false; };
  try {
    win.setSize(1360, 880); win.show();
    await wait(3500); await shot('0-arranque-3s'); await wait(5500); await shot('1-inicio');
    await js(`document.querySelector('[data-page=optimize]').click(); document.querySelector('#runOptimize').click(); true`);
    await until(`!document.querySelector('#runOptimize').disabled`, 120000); await wait(800);
    await shot('2-optimizar');
    await js(`document.querySelector('#main').scrollTop = 99999; true`); await wait(400); await shot('2b-optimizar-recs');
    await js(`(document.querySelector('#optRecs [data-dismiss]') || {click(){}}).click(); true`); await wait(900); await shot('2c-optimizar-descartada');
    await js(`document.querySelector('[data-page=home]').click(); true`); await wait(5000); await shot('1b-inicio-analizado');
    await js(`document.querySelector('[data-page=channels]').click(); true`); await wait(1200); await shot('3-canales-24');
    await js(`document.querySelector('#bandSeg [data-band="5"]').click(); true`); await wait(800); await shot('3b-canales-5');
    await js(`document.querySelector('[data-page=devices]').click(); true`); await wait(1500); await shot('4-dispositivos');
    await js(`document.querySelector('[data-page=router]').click(); true`); await until(`!document.querySelector('#detectRouter').disabled`, 30000); await wait(1000); await shot('5-modem');
    await js(`document.querySelector('[data-target=isp]') && document.querySelector('[data-target=isp]').click(); true`); await wait(600); await shot('5b-modem-isp');
    await js(`document.querySelector('[data-page=speed]').click(); document.querySelector('#speedRun').click(); true`);
    await wait(6000); await shot('6a-velocidad-midiendo');
    await until(`!document.querySelector('#speedRun').disabled`, 60000); await wait(800); await shot('6-velocidad');
    await js(`document.querySelector('[data-page=alerts]').click(); true`); await wait(1500); await shot('7-alertas');
    await js(`document.querySelector('#main').scrollTop = 99999; true`); await wait(400); await shot('7b-alertas-descartadas');
    await js(`(document.querySelector('#dismissedList [data-restore]') || {click(){}}).click(); true`); await wait(1200); await shot('7c-alertas-restaurada');
    await js(`document.querySelector('[data-page=settings]').click(); true`); await wait(800); await shot('8-ajustes');
    await js(`document.documentElement.dataset.theme='light'; document.querySelector('[data-page=channels]').click(); true`); await wait(900); await shot('9-claro-canales');
    await js(`document.querySelector('[data-page=home]').click(); true`); await wait(900); await shot('9b-claro-resumen');
  } catch (e) { errors.push('CAPTURE: ' + e.message); }
  fs.writeFileSync(path.join(outDir, 'console-errors.txt'), errors.join('\n'));
  done();
}

module.exports = { run };
