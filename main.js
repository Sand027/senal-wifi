'use strict';
const { app, BrowserWindow, ipcMain, Notification, Tray, Menu, nativeImage, nativeTheme, shell, safeStorage, session } = require('electron');
const path = require('path');

const Store = require('./src/backend/store');
const wifi = require('./src/backend/wifi');
const network = require('./src/backend/network');
const devices = require('./src/backend/devices');
const speed = require('./src/backend/speed');
const advisor = require('./src/backend/advisor');
const router = require('./src/backend/router');
const upnp = require('./src/backend/router/upnp');
const assist = require('./src/backend/router/assist');
const Monitor = require('./src/backend/monitor');
const Dismiss = require('./src/backend/dismiss');
const natcheck = require('./src/backend/natcheck');
const channelwatch = require('./src/backend/channelwatch');
const ps = require('./src/backend/ps');
const fs = require('fs');

const ICON = path.join(__dirname, 'assets', 'icon.png');
let win = null; let tray = null; let adminWin = null; let store = null; let monitor = null; let dismiss = null;
let quitting = false;
const cache = { adapter: null, adapterAt: 0, router: null, trace: null, analysis: null, devices: null, speed: null, dns: null, conn: null, traffic: null };

const isPrivateHost = (h) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h === 'localhost';

function send(type, data) { if (win && !win.isDestroyed()) win.webContents.send('event', { type, data }); }

async function getAdapter(force = false) {
  if (!force && cache.adapter && Date.now() - cache.adapterAt < 30000) return cache.adapter;
  const c = await network.config();
  cache.adapter = c.primary; cache.adapterAt = Date.now();
  return cache.adapter;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 980, minHeight: 640,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0e1013' : '#f4f5f7', title: 'Señal', icon: ICON, show: false,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'src', 'ui', 'index.html'));
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });
  win.on('closed', () => { win = null; });
  win.on('close', (e) => {
    const s = store.get('settings') || {};
    if (!quitting && s.runInBackground !== false) { e.preventDefault(); win.hide(); if (!store.get('trayHintShown')) { notify('Señal sigue en ejecución', 'El monitoreo continúa en segundo plano. Ábrela desde el ícono de la bandeja del sistema.'); store.set('trayHintShown', true); } }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: ICON, silent: false });
  n.on('click', () => openWindow('alerts'));
  n.show();
}

function openWindow(page) {
  if (!win) {
    createWindow();
    win.once('ready-to-show', () => {
      win.show();
      if (page) send('navigate', page);
    });
    return;
  }
  win.show();
  win.focus();
  if (page) send('navigate', page);
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Señal: monitoreo activo');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir Señal', click: () => openWindow() },
    { label: 'Ejecutar diagnóstico', click: () => openWindow('optimize') },
    { label: 'Prueba de velocidad', click: () => openWindow('speed') },
    { type: 'separator' },
    { label: 'Salir', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', () => openWindow());
}

// ---------- IPC ----------
const handle = (ch, fn) => ipcMain.handle(ch, async (_e, ...args) => {
  try { return { ok: true, data: await fn(...args) }; } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});

// Conexion y senal en paralelo; la latencia va aparte para no retrasar la primera pantalla
handle('overview', async () => {
  const [adapter, link] = await Promise.all([getAdapter(true), wifi.status().catch(() => null)]);
  return { adapter, link, history: monitor.history().slice(-120) };
});
handle('net:latency', async () => {
  const adapter = await getAdapter();
  const targets = [adapter && adapter.gateway, '1.1.1.1'].filter(Boolean);
  const pings = targets.length ? await network.ping(targets, 4) : [];
  return { gateway: pings.find((p) => p.target === (adapter && adapter.gateway)) || null, internet: pings.find((p) => p.target === '1.1.1.1') || null };
});

handle('wifi:scan', async () => { cache.analysis = await wifi.scanAndAnalyze({ allowDfs: !!(store.get('settings') || {}).allowDfs }); return cache.analysis; });
handle('wifi:status', () => wifi.status());
handle('net:trace', async () => { cache.trace = await network.trace(); return cache.trace; });
handle('net:dns', async () => { const a = await getAdapter(); cache.dns = await network.dnsBenchmark(a ? a.dns : []); return cache.dns; });
handle('devices:scan', async () => {
  let clients = [];
  if (cache.conn && cache.conn.capabilities.clients) { try { clients = await cache.conn.getClients(); } catch { /* el router no respondio */ } }
  cache.devices = await devices.discover(await getAdapter(), store, clients); return cache.devices;
});
handle('devices:rename', (mac, alias, type) => devices.rename(store, mac, alias, type));
handle('devices:forget', (mac) => devices.forget(store, mac));

async function speedContext() {
  const adapter = await getAdapter(true).catch(() => null);
  if (!adapter || !adapter.gateway) return null;
  if (adapter.type === 'lan') return { type: 'lan', key: JSON.stringify(['lan', adapter.ifIndex, adapter.gateway]) };
  const link = await wifi.status().catch(() => null);
  if (!link || !link.connected || !link.ssid || !link.bssid) return null;
  return { type: 'wifi', ssid: link.ssid, band: link.band, channel: link.channel,
    key: JSON.stringify(['wifi', adapter.ifIndex, adapter.gateway, link.ssid]), bssid: link.bssid };
}

let speedBusy = false;
async function runSpeed({ auto = false, quick = false } = {}) {
  if (speedBusy) throw new Error('Ya hay una prueba de velocidad en curso');
  speedBusy = true;
  try {
    const before = await speedContext();
    const r = await speed.run(auto || quick ? null : (p) => send('speed', p), { seconds: quick ? 4 : auto ? 5 : 8, uploadSeconds: quick ? 3 : undefined });
    const after = await speedContext();
    if (before && after && (before.key !== after.key || before.bssid !== after.bssid || before.channel !== after.channel)) {
      throw new Error('La conexión cambió durante la prueba. Vuelve a medir cuando se estabilice.');
    }
    r.connection = before && after ? {
      key: before.key, type: before.type, ssid: before.ssid, band: before.band, channel: before.channel,
    } : null;
    r.auto = auto; if (quick) r.source = 'diagnostico'; cache.speed = r;
    const hist = store.get('speedHistory') || []; hist.unshift(r); store.set('speedHistory', hist.slice(0, 400));
    return r;
  } finally { speedBusy = false; }
}
handle('speed:run', () => runSpeed());

// Prueba programada: cada N horas, sin intervencion, para ver como varia el servicio durante el dia
async function speedScheduleTick() {
  const s = store.get('settings') || {};
  const hours = Number(s.speedEveryHours) || 0;
  if (!hours || speedBusy) return;
  const last = (store.get('speedHistory') || []).find((x) => x.auto);
  if (last && Date.now() - last.at < hours * 3600e3) return;
  const lastTry = store.get('speedAutoTryAt') || 0;
  if (Date.now() - lastTry < 20 * 60e3) return; // si fallo, no insistir enseguida
  store.set('speedAutoTryAt', Date.now());
  try {
    const r = await runSpeed({ auto: true });
    send('speed-auto', r);
    if (s.planMbps && r.download < s.planMbps * 0.5) monitor.alert('slow', 'Velocidad por debajo del plan', `La prueba automatica midio ${r.download} Mbps de ${s.planMbps} Mbps contratados.`);
  } catch { /* sin internet o servidor ocupado: se reintenta mas tarde */ }
}
handle('speed:history', () => store.get('speedHistory') || []);

handle('router:detect', async () => {
  const adapter = await getAdapter();
  if (!adapter) throw new Error('Sin conexión de red');
  if (!cache.trace) cache.trace = await network.trace();
  let gwMac = null;
  if (cache.devices) { const g = cache.devices.devices.find((d) => d.isGateway); gwMac = g && g.mac; }
  cache.router = await router.detect({ gateway: adapter.gateway, gatewayMac: gwMac, upstream: cache.trace.upstreamModem });
  return { ...cache.router, trace: cache.trace, saved: store.get('routerLogin') || null };
});

// Tráfico en vivo a partir de los contadores UPnP del router
handle('router:traffic', async () => {
  const a = await getAdapter();
  const info = await upnp.gatewayInfo(a.gateway);
  if (!info.available || info.bytesReceived == null) return { available: false };
  const now = Date.now(); const prev = cache.traffic; cache.traffic = { t: now, rx: info.bytesReceived, tx: info.bytesSent };
  if (!prev || now - prev.t > 120000) return { available: true, warming: true, uptimeSeconds: info.uptimeSeconds };
  const dt = (now - prev.t) / 1000;
  const wrap = (cur, old) => (cur >= old ? cur - old : cur + 2 ** 32 - old); // contadores de 32 bits
  return { available: true, downMbps: (wrap(info.bytesReceived, prev.rx) * 8) / dt / 1e6, upMbps: (wrap(info.bytesSent, prev.tx) * 8) / dt / 1e6, uptimeSeconds: info.uptimeSeconds };
});

// --- Conectores directos (OpenWrt / TR-064) ---
handle('router:diagnose', async () => {
  const c = needConn();
  if (!c.diagnose) throw new Error('Este conector no tiene diagnostico');
  const report = await c.diagnose();
  const file = path.join(app.getPath('documents'), 'senal-diagnostico-modem.json');
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  shell.showItemInFolder(file);
  return { file, pages: report.pages.length };
});
handle('router:connect', async ({ kind, host, user, password, remember }) => {
  const c = router.connector(kind, { host, user, password });
  await c.connect();
  cache.conn = c;
  if (remember) { store.set('routerLogin', { kind, host, user }); store.setSecret(`router:${host}`, password); }
  let clients = null; if (c.capabilities.clients) { try { clients = (await c.getClients()).length; } catch { /* opcional */ } }
  return { kind, capabilities: c.capabilities, experimental: !!c.experimental, wifi: await c.getWifi(), clients };
});
handle('router:reconnect', async () => {
  const s = store.get('routerLogin'); if (!s) return null;
  const password = store.getSecret(`router:${s.host}`); if (!password) return null;
  const c = router.connector(s.kind, { host: s.host, user: s.user, password }); await c.connect(); cache.conn = c;
  return { kind: s.kind, capabilities: c.capabilities, wifi: await c.getWifi() };
});
const needConn = () => { if (!cache.conn) throw new Error('Primero conéctate a tu router'); return cache.conn; };
handle('router:wifi', () => needConn().getWifi());
handle('router:setChannel', (band, channel, width) => needConn().setChannel(band, channel, width));
handle('router:setPassword', (band, key) => { if (!key || key.length < 8 || key.length > 63) throw new Error('La contraseña debe tener entre 8 y 63 caracteres'); return needConn().setPassword(band, key); });
handle('router:clients', () => needConn().getClients());

// --- Asistente sobre la página web del módem ---
handle('admin:open', async (url) => {
  const u = new URL(url);
  if (!isPrivateHost(u.hostname)) throw new Error('Solo se permiten direcciones de tu red local');
  if (adminWin && !adminWin.isDestroyed()) { adminWin.loadURL(url); adminWin.show(); adminWin.focus(); return true; }
  const ses = session.fromPartition('persist:router');
  // Los módems usan certificados autofirmados: se aceptan solo para IPs privadas de tu red
  ses.setCertificateVerifyProc((req, cb) => cb(isPrivateHost(req.hostname) ? 0 : -3));
  adminWin = new BrowserWindow({
    width: 1100, height: 780, title: 'Panel del módem', icon: ICON, autoHideMenuBar: true,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  adminWin.webContents.setWindowOpenHandler(({ url: u2 }) => { try { if (isPrivateHost(new URL(u2).hostname)) { adminWin.loadURL(u2); } } catch { /* */ } return { action: 'deny' }; });
  adminWin.webContents.on('did-finish-load', () => send('admin', { loaded: true, url: adminWin.webContents.getURL() }));
  adminWin.on('closed', () => { adminWin = null; send('admin', { closed: true }); });
  await adminWin.loadURL(url);
  return true;
});
handle('admin:assist', async (action, payload) => {
  if (!adminWin || adminWin.isDestroyed()) throw new Error('Abre primero el panel del módem');
  const code = assist.pageScript(action, payload);
  const frames = adminWin.webContents.mainFrame.framesInSubtree;
  const results = [];
  for (const f of frames) { try { const r = await f.executeJavaScript(code); if (r) results.push(r); } catch { /* marco inaccesible */ } }
  adminWin.focus();
  return results.reduce((a, r) => ({ channel24: a.channel24 + r.channel24, channel5: a.channel5 + r.channel5, width: a.width + r.width, password: a.password + r.password, applied: a.applied.concat(r.applied), saveButton: a.saveButton || !!r.saveButton }), { channel24: 0, channel5: 0, width: 0, password: 0, applied: [], saveButton: false });
});

// --- Diagnóstico completo ---
handle('optimize', async () => {
  const step = (id, status) => send('optimize', { id, status });
  step('adapter', 'run'); const adapter = await getAdapter(true); step('adapter', 'done');
  step('link', 'run'); let link = null; try { link = await wifi.status(); } catch { /* */ } step('link', 'done');
  // La latencia se mide antes del escaneo: escanear saca al adaptador de su canal y falsea el resultado
  step('ping', 'run'); const pings = await network.ping([adapter.gateway, '1.1.1.1'], 10); step('ping', 'done');
  step('scan', 'run'); try { cache.analysis = await wifi.scanAndAnalyze({ allowDfs: !!(store.get('settings') || {}).allowDfs }); step('scan', 'done'); } catch (e) { step('scan', 'error'); }
  step('trace', 'run'); cache.trace = await network.trace(); step('trace', 'done');
  step('devices', 'run'); try { cache.devices = await devices.discover(adapter, store); step('devices', 'done'); } catch { step('devices', 'error'); }
  step('router', 'run'); try { const g = cache.devices && cache.devices.devices.find((d) => d.isGateway); cache.router = await router.detect({ gateway: adapter.gateway, gatewayMac: g && g.mac, upstream: cache.trace.upstreamModem }); step('router', 'done'); } catch { step('router', 'error'); }
  step('dns', 'run'); try { cache.dns = await network.dnsBenchmark(adapter.dns || []); step('dns', 'done'); } catch { step('dns', 'error'); }
  const settings = store.get('settings') || {};
  const inetPing = pings.find((p) => p.target === '1.1.1.1');
  // Doble NAT: se comprueba si hay DMZ (el resultado se recuerda 12 h; casi nunca cambia)
  let nat = null;
  if (cache.trace && cache.trace.doubleNat) {
    step('nat', 'run');
    nat = await natStatus(adapter, false);
    step('nat', nat.status === 'unknown' ? 'error' : 'done');
  }
  // Velocidad: se reutiliza una prueba de las últimas 2 h; si no hay, se hace una corta
  step('speed', 'run');
  const sp = await diagSpeed(settings, inetPing);
  step('speed', sp.result ? 'done' : 'error');
  const channelFindings = channelwatch.evaluate(monitor.history(), cache.analysis);
  const result = advisor.evaluate({
    link, adapter, analysis: cache.analysis, pings: { gateway: pings.find((p) => p.target === adapter.gateway), internet: inetPing },
    trace: cache.trace, speed: sp.result, speedError: sp.error, planMbps: settings.planMbps, devices: cache.devices && cache.devices.devices, dns: cache.dns, router: cache.router,
    nat, channelFindings,
  });
  const out = { ...result, at: Date.now(), link, adapter, analysis: cache.analysis, router: cache.router, trace: cache.trace, dns: cache.dns, pings, devices: cache.devices, nat, speed: sp.result };
  store.set('lastReport', { score: out.score, label: out.label, parts: out.parts, notes: out.notes, basis: out.basis, metrics: out.metrics, recommendations: out.recommendations, at: out.at });
  const scores = store.get('scoreHistory') || []; scores.push({ t: out.at, score: out.score }); store.set('scoreHistory', scores.slice(-100));
  return withDismissals(out);
});

/** Oculta las recomendaciones descartadas (y olvida los descartes cuya condición cambió). */
function withDismissals(report) {
  if (!report) return report;
  const r = dismiss.filter(report.recommendations || []);
  return { ...report, recommendations: r.visible, hiddenCount: r.hidden.length };
}

async function natStatus(adapter, force) {
  const prev = store.get('natCheck');
  if (!force && prev && prev.gateway === adapter.gateway && Date.now() - prev.at < 12 * 3600e3 && prev.status !== 'unknown') return prev;
  const r = await natcheck.check({ gateway: adapter.gateway, localIp: adapter.ip }).catch((e) => ({ status: 'unknown', at: Date.now(), reason: String(e.message || e) }));
  const saved = { ...r, gateway: adapter.gateway };
  store.set('natCheck', saved);
  return saved;
}
handle('nat:check', async () => {
  const adapter = await getAdapter();
  if (!cache.trace) cache.trace = await network.trace();
  if (!cache.trace.doubleNat) return { status: 'none', at: Date.now() };
  return natStatus(adapter, true);
});

async function diagSpeed(settings, inetPing) {
  const hist = store.get('speedHistory') || [];
  const current = await speedContext();
  const recent = current && hist.find((x) => x.connection?.key === current.key &&
    x.connection.channel === current.channel && x.connection.band === current.band &&
    x.download > 0 && Date.now() - x.at < 2 * 3600e3);
  if (recent) return { result: recent };
  if (settings.diagSpeed === false) return { result: null, error: 'Desactivada en Ajustes' };
  if (inetPing && inetPing.loss === 100) return { result: null, error: 'Sin salida a internet' };
  if (speedBusy) return { result: null, error: 'Había otra prueba de velocidad en curso' };
  try {
    const r = await runSpeed({ quick: true });
    return r.download > 0 ? { result: r } : { result: null, error: 'La prueba no recibió datos' };
  } catch (e) {
    return { result: null, error: String(e.message || e) };
  }
}

handle('report:last', () => ({ report: withDismissals(store.get('lastReport') || null), scores: store.get('scoreHistory') || [] }));

handle('settings:get', () => ({ intervalSec: 60, deviceScanMin: 15, notifyNewDevices: true, notifySignal: true, notifyOutage: true, notifyLatency: true, runInBackground: true, startWithWindows: false, theme: 'system', speedEveryHours: 0, allowDfs: false, planMbps: null, diagSpeed: true, notifyChannel: true, ...(store.get('settings') || {}) }));
handle('settings:set', (s) => {
  store.set('settings', { ...(store.get('settings') || {}), ...s });
  if ('theme' in s) nativeTheme.themeSource = s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system';
  if ('startWithWindows' in s) app.setLoginItemSettings({ openAtLogin: !!s.startWithWindows, args: ['--hidden'] });
  if (Object.keys(s).some(k => ['intervalSec', 'deviceScanMin'].includes(k))) monitor.start();
  return true;
});
// Alertas del monitoreo, sin las descartadas
const visibleAlerts = () => (store.get('alerts') || []).filter((a) => !dismiss.isSuppressed({ key: a.key, sig: a.sig ?? '', severity: a.level }));
handle('alerts:get', () => visibleAlerts());
handle('alerts:dismiss', (item) => {
  if (!item || typeof item.key !== 'string') throw new Error('Alerta inválida');
  dismiss.dismiss({ key: item.key, sig: item.sig ?? '', severity: item.severity || item.level || 'medium', title: String(item.title || '').slice(0, 200), detail: String(item.detail || item.body || '').slice(0, 600), source: item.source === 'alert' ? 'alert' : 'rec' });
  return true;
});
handle('alerts:restore', (key) => dismiss.restore(String(key)));
handle('alerts:dismissed', () => dismiss.list());
handle('alerts:read', () => { store.set('alerts', (store.get('alerts') || []).map((a) => ({ ...a, read: true }))); return true; });
handle('alerts:clear', () => { store.set('alerts', []); return true; });
handle('history:get', () => monitor.history());
handle('shell:open', (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return true; });

// ---------- Ciclo de vida ----------
// Modo de captura (pruebas): usa una copia de los datos en otra carpeta para no tocar los reales
// ni chocar con la app instalada que esté abierta.
const capArg = process.argv.find((a) => a.startsWith('--capture='));
if (capArg && !app.isPackaged) {
  const dir = path.join(capArg.split('=')[1], 'userdata');
  fs.mkdirSync(dir, { recursive: true });
  try { const dst = path.join(dir, 'senal-data.json'); if (!fs.existsSync(dst)) fs.copyFileSync(path.join(app.getPath('appData'), 'Señal', 'senal-data.json'), dst); } catch { /* sin datos previos */ }
  app.setPath('userData', dir);
}
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (app.isReady() && store) openWindow(); });
app.setAppUserModelId('com.senal.wifi');

app.whenReady().then(() => {
  store = Store.create(app.getPath('userData'), safeStorage);
  ps.setCacheDir(app.getPath('userData'));
  const th = (store.get('settings') || {}).theme; if (th === 'light' || th === 'dark') nativeTheme.themeSource = th;
  dismiss = Dismiss.create(store);
  monitor = Monitor.create({ store, notify, emit: send, getAdapter, dismiss });
  createWindow();
  createTray();
  monitor.start();
  setInterval(speedScheduleTick, 60 * 1000);
  // Modo de captura para pruebas automáticas: --capture=<carpeta>
  if (capArg && !app.isPackaged) require('./test/capture').run(win, capArg.split('=')[1], () => { quitting = true; app.quit(); });
});
app.on('before-quit', () => { quitting = true; store && store.flush(); });
app.on('window-all-closed', () => app.quit());
