'use strict';
// Prueba del asistente sobre una página de módem simulada (con iframe, como los ONT Huawei/ZTE).
// Ejecutar: electron test/assist-test.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pageScript } = require('../src/backend/router/assist');

const inner = `<!doctype html><html><body><h3>WLAN Advanced Configuration</h3><table>
<tr><td>Band</td><td>2.4G</td></tr>
<tr><td>Channel</td><td><select id="Channel" name="x.Channel"><option value="0">Auto</option>${Array.from({ length: 13 }, (_, i) => `<option value="${i + 1}" ${i + 1 === 3 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></td></tr>
<tr><td>Channel Width</td><td><select id="Width"><option value="0">Auto 20/40 MHz</option><option value="1">20 MHz</option><option value="2" selected>40 MHz</option></select></td></tr>
<tr><td>WPA PreSharedKey</td><td><input type="password" id="wlWpaPsk" name="x.PreSharedKey" value="vieja123"></td></tr>
</table><button id="btnApply">Apply</button><script>window.changes=[];document.getElementById('Channel').addEventListener('change',e=>changes.push('ch='+e.target.value));</script></body></html>`;
const outer = `<!doctype html><html><body><h1>ONT</h1><iframe id="f" src="inner.html" style="width:800px;height:500px"></iframe></body></html>`;

app.whenReady().then(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'senal-assist-'));
  fs.writeFileSync(path.join(dir, 'index.html'), outer); fs.writeFileSync(path.join(dir, 'inner.html'), inner);
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await win.loadFile(path.join(dir, 'index.html'));
  await new Promise((r) => setTimeout(r, 800));
  const run = async (action, payload) => {
    const out = [];
    for (const f of win.webContents.mainFrame.framesInSubtree) { try { out.push(await f.executeJavaScript(pageScript(action, payload))); } catch (e) { out.push({ error: e.message }); } }
    return out;
  };
  const hi = await run('highlight', { ch24: 11 });
  const ap = await run('apply', { ch24: 11, width24: 20, password: 'Luna-Cactus-Rio-47' });
  const frame = win.webContents.mainFrame.frames[0];
  const state = await frame.executeJavaScript(`({ ch: document.getElementById('Channel').value, w: document.getElementById('Width').value, psk: document.getElementById('wlWpaPsk').value, changes: window.changes, saveMarked: document.getElementById('btnApply').style.outline })`);
  console.log(JSON.stringify({ highlight: hi, apply: ap, state }, null, 1));
  const ok = state.ch === '11' && state.w === '1' && state.psk === 'Luna-Cactus-Rio-47' && state.changes.includes('ch=11') && /solid/.test(state.saveMarked);
  console.log(ok ? 'ASSIST TEST: PASS' : 'ASSIST TEST: FAIL');
  app.exit(ok ? 0 : 1);
});
