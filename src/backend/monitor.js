'use strict';
// Vigilancia en segundo plano: cada minuto mide señal y latencia, guarda historial
// y avisa cuando algo cambia (señal débil, cortes, latencia alta, dispositivos nuevos, canal en Auto).
const wifi = require('./wifi');
const network = require('./network');
const devices = require('./devices');
const channelwatch = require('./channelwatch');

const MAX_POINTS = 24 * 60; // 24 h a 1 muestra/min
const SCAN_EVERY = 10; // cada 10 muestras se fuerza un escaneo para ver ambas bandas

const LEVEL_OF = { high: 'bad', medium: 'warn', low: 'info', ok: 'ok' };

function create({ store, notify, emit, getAdapter, dismiss, getSettings }) {
  let timer, devTimer, firstTick, firstDeviceTick;
  let running = false; let scanning = false; let ticks = 0;
  const state = { weakStreak: 0, offline: false, lastAlertAt: {} };

  const settings = () => ({ intervalSec: 60, deviceScanMin: 15, notifyNewDevices: true, notifySignal: true, notifyOutage: true, notifyLatency: true, allowDfs: false, ...(getSettings ? getSettings() : store.get('settings') || {}) });

  /**
   * Registra una alerta. opts.sig = huella de la condición (para poder descartarla).
   * No se registra si el usuario la descartó y la condición no cambió ni empeoró.
   */
  function alert(key, title, body, level = 'warn', opts = {}) {
    const sig = opts.sig ?? '';
    if (dismiss && dismiss.isSuppressed({ key, sig, severity: level })) return null;
    const now = Date.now();
    if (!opts.condition && state.lastAlertAt[key] && now - state.lastAlertAt[key] < 20 * 60 * 1000) return null; // anti-spam
    state.lastAlertAt[key] = now;
    const a = { id: `${key}-${now}`, key, sig, title, body, level, at: now, read: false, ...(opts.action ? { action: opts.action } : {}) };
    const list = store.get('alerts') || [];
    // Una alerta de condición sustituye a la anterior con la misma clave
    const rest = opts.condition ? list.filter((x) => x.key !== key) : list;
    rest.unshift(a); store.set('alerts', rest.slice(0, 200));
    notify && notify(title, body);
    emit && emit('alert', a);
    return a;
  }

  /** Alertas que dependen de una condición: avisan una vez y otra vez solo si la condición cambia. */
  function conditions(findings, prefix) {
    const cur = store.get('conditions') || {};
    const active = new Set();
    for (const f of findings) {
      active.add(f.key);
      if (cur[f.key] === f.sig) continue;
      cur[f.key] = f.sig;
      alert(f.key, f.title, f.detail, LEVEL_OF[f.severity] || 'warn', { sig: f.sig, condition: true, action: f.action });
    }
    for (const k of Object.keys(cur)) if (k.startsWith(prefix) && !active.has(k)) delete cur[k];
    store.set('conditions', cur);
  }

  async function tick() {
    if (running) return; running = true;
    try {
      const s = settings();
      const adapter = await getAdapter();
      const targets = [adapter && adapter.gateway, '1.1.1.1'].filter(Boolean);
      // Primero la latencia: un escaneo saca al adaptador de su canal unos instantes
      const pings = targets.length ? await network.ping(targets, 4) : [];
      const fresh = ticks++ % SCAN_EVERY === 0;
      let snap = { link: null, analysis: null };
      try { snap = await wifi.snapshot({ fresh, allowDfs: !!s.allowDfs }); } catch { /* sin WiFi */ }
      const link = snap.link;
      const gw = pings.find((p) => p.target === (adapter && adapter.gateway));
      const inet = pings.find((p) => p.target === '1.1.1.1');
      const point = { t: Date.now(), rssi: link && link.connected ? link.rssi : null, band: link && link.band, channel: link && link.channel, gw: gw ? gw.avg : null, gwLoss: gw ? gw.loss : null, inet: inet ? inet.avg : null, inetLoss: inet ? inet.loss : null, wired: adapter ? adapter.type === 'lan' : false };
      const own = channelwatch.sample(snap.analysis);
      if (own) point.own = own;
      const hist = store.get('history') || [];
      hist.push(point); store.set('history', hist.slice(-MAX_POINTS));
      emit && emit('tick', point);

      // Canales: solo con un escaneo completo (la lista en caché puede no traer ambas bandas)
      if (fresh && snap.analysis && s.notifyChannel !== false) conditions(channelwatch.evaluate(hist, snap.analysis), 'chan-');

      state.weakStreak = s.notifySignal && point.rssi != null && point.rssi < -75 ? state.weakStreak + 1 : 0;
      if (state.weakStreak === 3) {
        alert('weak', 'Señal WiFi débil', `Tres muestras seguidas por debajo de −75 dBm. Última: ${point.rssi} dBm. Acércate al módem o revisa interferencias.`, point.rssi < -82 ? 'bad' : 'warn', { sig: point.rssi < -82 ? 'muy-debil' : 'debil' });
      }
      if (s.notifyOutage && inet) {
        if (inet.loss === 100 && !state.offline) {
          const [backup] = await network.ping(['9.9.9.9'], 2);
          if (backup?.loss === 100) {
            state.offline = true;
            const local = gw && gw.loss < 100 ? 'El módem responde.' : 'Revisa primero el enlace local.';
            alert('down', 'Sin respuesta por ping', 'Dos destinos de internet no respondieron. ' + local, 'warn');
          }
        }
        else if (inet.loss < 100 && state.offline) { state.offline = false; state.lastAlertAt.up = 0; alert('up', 'Ping exterior restablecido', 'El destino de prueba vuelve a responder.', 'ok'); }
      }
      if (s.notifyLatency && gw && (gw.loss >= 25 || gw.avg > 80)) {
        const grave = gw.loss >= 50 || gw.avg > 200;
        alert('lat', 'Tu WiFi está inestable', `Al módem: ${gw.avg ?? '—'} ms y ${gw.loss}% de pérdida.`, grave ? 'bad' : 'warn', { sig: grave ? 'grave' : 'leve' });
      }
    } catch (e) {
      emit && emit('monitor-error', String(e.message || e));
    } finally { running = false; }
  }

  async function deviceTick() {
    const s = settings();
    if (!s.notifyNewDevices || scanning) return;
    scanning = true;
    try {
      const adapter = await getAdapter();
      const r = await devices.discover(adapter, store);
      const fresh = r.devices.filter((d) => d.online && d.isNew && !d.trusted);
      const notified = new Set(store.get('notifiedDevices') || []);
      const toNotify = fresh.filter((d) => !notified.has(d.mac));
      if (toNotify.length === 1) { const d = toNotify[0]; alert(`dev-${d.mac}`, 'Nuevo dispositivo conectado', `${d.name || d.vendor || 'Dispositivo desconocido'} (${d.ip}) se unió a tu red.`, 'info'); }
      else if (toNotify.length > 1) alert(`devs-${Date.now()}`, `${toNotify.length} dispositivos nuevos`, toNotify.slice(0, 4).map((d) => `${d.name || d.vendor || 'Desconocido'} (${d.ip})`).join(', ') + (toNotify.length > 4 ? '…' : ''), 'info');
      toNotify.forEach((d) => notified.add(d.mac)); store.set('notifiedDevices', [...notified]);
      emit && emit('devices', r);
    } catch { /* ignorar */ } finally { scanning = false; }
  }

  return {
    start() {
      this.stop();
      const s = settings();
      // La primera muestra espera unos segundos para no competir con la carga de la ventana
      firstTick = setTimeout(tick, 6000);
      timer = setInterval(tick, s.intervalSec * 1000);
      devTimer = setInterval(deviceTick, s.deviceScanMin * 60 * 1000);
      firstDeviceTick = setTimeout(deviceTick, 30 * 1000);
    },
    stop() { clearInterval(timer); clearInterval(devTimer); clearTimeout(firstTick); clearTimeout(firstDeviceTick); },
    tick,
    alert,
    conditions,
    history: () => store.get('history') || [],
  };
}

module.exports = { create };
