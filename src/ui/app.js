/* global senal, Charts, icon, paintIcons */
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = Charts.esc;
const S = { band: '2.4', analysis: null, devices: null, report: null, router: null, target: 'main', conn: null, settings: null, adminOpen: false, speedHist: [], history: [] };

// ---------- utilidades ----------
function toast(msg, err = false, ms = 3800) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}
function modal(html, onMount, onCancel) {
  const m = $('#modal'); $('#modalBox').innerHTML = html; m.hidden = false; paintIcons($('#modalBox'));
  const anterior = document.activeElement;
  const close = () => { m.hidden = true; m.onkeydown = null; anterior?.focus(); };
  const cancel = () => { close(); onCancel?.(); };
  m.onclick = (e) => { if (e.target === m) cancel(); };
  m.onkeydown = (e) => { if (e.key === 'Escape') cancel(); };
  $('#modalBox').querySelector('input, button')?.focus();
  onMount && onMount($('#modalBox'), close);
  return close;
}
function confirmBox(title, text, okLabel = 'Confirmar') {
  return new Promise((res) => modal(`<h3>${esc(title)}</h3><p class="muted">${text}</p><div class="modal-actions"><button class="btn" data-x>Cancelar</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div>`,
    (box, close) => { box.querySelector('[data-x]').onclick = () => { close(); res(false); }; box.querySelector('[data-ok]').onclick = () => { close(); res(true); }; }, () => res(false)));
}
async function busy(btn, fn) {
  if (btn.disabled) return; const html = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<span class="spinner"></span>${esc(btn.textContent.trim())}`;
  try { return await fn(); } catch (e) { toast(e.message || String(e), true, 6000); } finally { btn.disabled = false; btn.innerHTML = html; }
}
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); if (s < 60) return 'hace un momento'; if (s < 3600) return `hace ${Math.round(s / 60)} min`; if (s < 86400) return `hace ${Math.round(s / 3600)} h`; return new Date(t).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }); };
const fmtRate = (v) => (v == null ? '—' : v >= 100 ? `${Math.round(v)} <span class="unit">Mbps</span>` : v >= 1 ? `${v.toFixed(1)} <span class="unit">Mbps</span>` : `${Math.round(v * 1000)} <span class="unit">kbps</span>`);
const sigInfo = (rssi) => (rssi == null ? { label: 'Sin datos', level: 0 } : rssi >= -55 ? { label: 'Excelente', level: 4 } : rssi >= -65 ? { label: 'Buena', level: 3 } : rssi >= -72 ? { label: 'Aceptable', level: 2 } : rssi >= -80 ? { label: 'Débil', level: 1 } : { label: 'Muy débil', level: 0 });
const sigColor = (rssi) => (rssi >= -67 ? 'var(--ok)' : rssi >= -78 ? 'var(--warn)' : 'var(--bad)');
const scoreColor = (s) => Charts.toneColor(s);
const TYPE_NAMES = { phone: 'Teléfono', tablet: 'Tablet', computer: 'Computadora', tv: 'TV / streaming', speaker: 'Bocina inteligente', iot: 'Domótica', printer: 'Impresora', console: 'Consola', network: 'Equipo de red', camera: 'Cámara', apple: 'Apple', router: 'Router', unknown: 'Sin identificar' };
const SEV = { high: 'Alta', medium: 'Media', low: 'Baja', ok: 'Correcto' };

function applyTheme(t) { if (t && t !== 'system') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }

// ---------- navegación ----------
function go(page) {
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  $$('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${page}`));
  for (const button of $$('#nav button')) {
    if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  $('#main').scrollTop = 0;
  const onEnter = {
    home: () => { drawLatSpark(); refreshTraffic(); setTimeout(refreshTraffic, 1500); },
    channels: () => (S.analysis ? renderChannels() : scan()),
    devices: () => (S.devices ? renderDevices() : scanDevices()),
    router: () => (S.router ? renderRouter() : detectRouter()),
    alerts: loadAlerts, speed: loadSpeedHistory, settings: loadSettings,
  };
  onEnter[page] && onEnter[page]();
}
$('#nav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.page); });
document.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); go(g.dataset.go); } });
let resizeT; window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => {
  const p = ($('.page.active') || {}).id;
  if (p === 'page-channels' && S.analysis) Charts.spectrum($('#spectrum'), S.analysis, S.band);
  if (p === 'page-home') drawLatSpark();
  if (p === 'page-speed') { Charts.speedHistory($('#speedHist'), S.speedHist); Charts.speedByHour($('#speedHours'), S.speedHist); }
  if (p === 'page-alerts') Charts.historyChart($('#histChart'), S.history);
}, 150); });

// ---------- RESUMEN ----------
function partsHtml(report) {
  const names = { signal: 'Señal', channel: 'Canal', latency: 'Estabilidad', speed: 'Velocidad', security: 'Seguridad' };
  const notes = report.notes || {};
  return Object.entries(names).map(([k, n]) => {
    const v = report.parts[k];
    if (v == null) {
      const why = notes[k] || 'Sin datos';
      return `<div class="part" title="${esc(why)}">${n}<b class="na">No disponible</b><span class="why">${esc(why)}</span></div>`;
    }
    return `<div class="part">${n}<b>${v}</b><div class="pbar"><i style="width:${v}%;background:${scoreColor(v)}"></i></div></div>`;
  }).join('');
}
function basisHtml(report) {
  const m = report.metrics;
  if (!m || m.used >= m.total) return '';
  return `<div class="basis">Puntaje calculado con ${m.used} de ${m.total} métricas; las no disponibles no cuentan.</div>`;
}
function renderHealth(report) {
  Charts.gauge($('#healthGauge'), report ? report.score : null);
  if (!report) return;
  const n = report.recommendations.filter((r) => r.severity === 'high' || r.severity === 'medium').length;
  $('#healthLabel').textContent = report.label ? report.label.text : 'Sin datos';
  $('#healthHint').textContent = `Diagnóstico de ${ago(report.at)}. ${n === 0 ? 'Sin pendientes.' : n === 1 ? '1 recomendación pendiente.' : `${n} recomendaciones pendientes.`}`;
  $('#healthParts').innerHTML = partsHtml(report) + basisHtml(report);
  renderRecs($('#homeRecs'), report.recommendations.slice(0, 3), true);
}

function renderRecs(el, recs, compact = false) {
  el.innerHTML = recs.map((r, i) => {
    const canDismiss = !compact && r.key && r.key !== 'all-good';
    const actions = compact ? '' : `<div class="rec-actions">${r.action ? actionButton(r.action) : ''}${canDismiss ? `<button class="btn sm ghost" data-dismiss="${i}" title="Ocultar mientras la condición no cambie">Descartar</button>` : ''}</div>`;
    return `<div class="rec ${r.severity}"><span class="sev">${SEV[r.severity] || ''}</span><div><h4>${esc(r.title)}</h4><p>${esc(r.detail)}</p></div>${actions}</div>`;
  }).join('');
  el.querySelectorAll('[data-action]').forEach((b) => { b.onclick = () => runAction(JSON.parse(b.dataset.action), b); });
  el.querySelectorAll('[data-dismiss]').forEach((b) => { b.onclick = () => dismissRec(recs[Number(b.dataset.dismiss)]); });
  if (compact) el.querySelectorAll('.rec').forEach((r) => { r.onclick = () => go('optimize'); });
}
async function dismissRec(r) {
  await senal.alerts.dismiss({ key: r.key, sig: r.sig, severity: r.severity, title: r.title, detail: r.detail, source: 'rec' });
  if (S.report) {
    S.report.recommendations = S.report.recommendations.filter((x) => x.key !== r.key);
    S.report.hiddenCount = (S.report.hiddenCount || 0) + 1;
    renderHealth(S.report);
    if ($('#optResult').innerHTML) renderOptResult(S.report);
  }
  toast('Descartada. Reaparece si la condición cambia; puedes restaurarla en Alertas.');
}
function actionButton(a) {
  const label = { channel: 'Aplicar', width: 'Aplicar', password: 'Cambiar', dns: 'Ver cómo', devices: 'Revisar', nat: 'Comprobar' }[a.type] || 'Ver';
  return `<button class="btn sm" data-action='${esc(JSON.stringify(a))}'>${label}</button>`;
}
function runAction(a, btn) {
  if (a.type === 'nat') {
    busy(btn, async () => {
      const r = await senal.nat.check();
      const msg = { mitigated: 'Doble NAT mitigado: la DMZ funciona.', unmitigated: 'Sin mitigar: desde internet no se llega a tu router.', none: 'No hay doble NAT.' }[r.status] || `No se pudo comprobar: ${r.reason || ''}`;
      toast(`${msg} Vuelve a ejecutar el diagnóstico para actualizar el resultado.`, r.status === 'unknown', 8000);
    });
    return;
  }
  if (a.type === 'channel' || a.type === 'width') { go('router'); setTimeout(() => $('#routerMethod').scrollIntoView({ behavior: 'smooth' }), 200); }
  else if (a.type === 'password') { go('router'); setTimeout(() => $('#pwdCard').scrollIntoView({ behavior: 'smooth' }), 200); }
  else if (a.type === 'devices') go('devices');
  else if (a.type === 'dns') modal(`<h3>Cambiar el DNS a ${esc(a.ip)}</h3><p class="muted">En el módem (aplica a todos los equipos): <span class="path">DHCP › DNS primario</span> o <span class="path">Red local › DNS</span>, valor <b>${esc(a.ip)}</b>.<br><br>Solo en este equipo: Configuración de Windows › Red e Internet › tu conexión › Asignación de servidor DNS › Editar.</p><div class="modal-actions"><button class="btn primary" data-x>Cerrar</button></div>`, (b, c) => { b.querySelector('[data-x]').onclick = c; });
}

async function refreshOverview() {
  try {
    const o = await senal.overview();
    S.overview = o;
    const a = o.adapter; const l = o.link;
    if (!a) { $('#homeSub').textContent = 'Sin conexión de red activa.'; return; }
    const wired = a.type === 'lan';
    $('#homeSub').textContent = wired ? `Conexión por cable · ${a.linkSpeed} · ${a.ip}` : l && l.connected ? `${l.ssid} · WiFi ${l.band} GHz · ${a.ip}` : 'WiFi desconectado';
    const lv = wired ? { label: 'Cable', level: 4 } : sigInfo(l && l.rssi);
    $$('#sigBars span').forEach((s, i) => s.classList.toggle('on', i < lv.level));
    $('#connSsid').textContent = wired ? 'Ethernet' : (l && l.ssid) || 'Sin WiFi';
    $('#connMeta').textContent = wired ? a.description : l && l.connected ? `${lv.label} · ${l.rssi} dBm` : '';
    const kv = wired
      ? [['Enlace', a.linkSpeed], ['IP', a.ip], ['Puerta de enlace', a.gateway]]
      : l && l.connected ? [['Banda', `${l.band} GHz, canal ${l.channel}`], ['Ancho de canal', l.width ? `${l.width} MHz` : '—'], ['Enlace', `${l.rxRate} Mbps`], ['Estándar', l.phy], ['Seguridad', l.security || '—']] : [];
    $('#connKv').innerHTML = kv.map(([k, v]) => `<span>${k}</span><span>${esc(v)}</span>`).join('');
    S.history = o.history || []; drawLatSpark();
    refreshLatency();
  } catch (e) { $('#homeSub').textContent = e.message; }
}
// La latencia se pide aparte: tarda un par de segundos y no debe retrasar el resto del resumen
async function refreshLatency() {
  try {
    const { gateway: g, internet: n } = await senal.latency();
    const ms = (p, limit) => (p && p.avg != null ? `<span style="color:${p.avg > limit ? 'var(--warn)' : 'inherit'}">${Math.round(p.avg)}</span> <span class="unit">ms</span>` : '—');
    $('#latGw').innerHTML = ms(g, 20);
    $('#latNet').innerHTML = n && n.avg == null ? '<span style="color:var(--bad)">Sin respuesta</span>' : ms(n, 80);
  } catch { /* se reintenta en el siguiente ciclo */ }
}
function drawLatSpark() {
  const h = (S.history || []).slice(-120);
  Charts.sparkline($('#latSpark'), [h.map((p) => p.gw), h.map((p) => p.inet)]);
  $('#latNote').textContent = h.length > 1 ? `Últimos ${h.length} min` : 'Una muestra por minuto';
}

async function refreshTraffic() {
  if (!$('#page-home').classList.contains('active')) return;
  try {
    const t = await senal.router.traffic();
    if (!t.available) { $('#trNote').textContent = 'El router no expone contadores de tráfico (UPnP desactivado).'; return; }
    if (t.warming) return;
    $('#trDown').innerHTML = fmtRate(t.downMbps); $('#trUp').innerHTML = fmtRate(t.upMbps);
    $('#trNote').textContent = 'Total de la red, según el router';
  } catch { $('#trNote').textContent = 'No se pudieron leer los contadores.'; }
}

function renderTopo() {
  const r = S.router; const o = S.overview; const a = o && o.adapter;
  const node = (ic, title, sub, me) => `<div class="node${me ? ' me' : ''}"><div class="bubble">${icon(ic)}</div><b>${esc(title)}</b><span>${esc(sub || ' ')}</span></div>`;
  const link = (t) => `<div class="link"><span>${esc(t || '')}</span></div>`;
  const parts = [node('globe', 'Internet', r && r.main && r.main.upnp && r.main.upnp.externalIp ? r.main.upnp.externalIp : '')];
  if (r && r.isp) parts.push(link(''), node('isp', 'Módem del proveedor', `${r.isp.vendor.name.split(' (')[0]} · ${r.isp.ip}`));
  if (r) parts.push(link(''), node('router', r.main.model || r.main.vendor.name, r.main.ip));
  else if (a) parts.push(link(''), node('router', 'Router', a.gateway));
  if (a) parts.push(link(a.type === 'lan' ? 'Cable' : `WiFi ${o.link && o.link.band ? o.link.band + ' GHz' : ''}`), node('pc', 'Este equipo', a.ip, true));
  $('#topo').innerHTML = parts.join('');
}

function renderHomeDevices() {
  const d = S.devices; const el = $('#homeDevices'); if (!el || !d) return;
  const on = d.devices.filter((x) => x.online);
  const byType = {}; on.forEach((x) => { byType[x.type] = (byType[x.type] || 0) + 1; });
  const fresh = on.filter((x) => x.isNew && !x.trusted).length;
  el.innerHTML = `<div class="duo"><div><div class="muted small">En línea</div><div class="big">${on.length}</div></div><div><div class="muted small">Nuevos</div><div class="big" style="color:${fresh ? 'var(--warn)' : 'inherit'}">${fresh}</div></div></div>
    <div class="muted small">${Object.entries(byType).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t, n]) => `${n} ${(TYPE_NAMES[t] || t).toLowerCase()}`).join(' · ')}</div>`;
}

// ---------- DIAGNÓSTICO ----------
const STEPS = [['adapter', 'Conexión del equipo'], ['link', 'Señal WiFi'], ['ping', 'Latencia y pérdida'], ['scan', 'Redes vecinas y canales'], ['trace', 'Ruta a internet'], ['devices', 'Dispositivos'], ['router', 'Identificación del módem'], ['dns', 'Servidores DNS'], ['nat', 'Doble NAT y DMZ'], ['speed', 'Velocidad']];
const stepState = {};
function renderSteps() { $('#optSteps').innerHTML = STEPS.map(([id, t]) => `<li class="${stepState[id] || ''}"><span class="st"></span>${t}</li>`).join(''); }
async function runOptimize(btn) {
  Object.keys(stepState).forEach((k) => delete stepState[k]); renderSteps();
  await busy(btn, async () => {
    const r = await senal.optimize();
    S.report = r; S.analysis = r.analysis || S.analysis; S.router = r.router || S.router;
    if (r.devices) { S.devices = r.devices; renderHomeDevices(); }
    renderHealth(r); renderOptResult(r); renderTopo();
  });
}
function renderOptResult(r) {
  const nHigh = r.recommendations.filter((x) => x.severity === 'high').length;
  const nMed = r.recommendations.filter((x) => x.severity === 'medium').length;
  $('#optResult').innerHTML = `<div class="result-head"><div class="gauge-wrap"><svg class="gauge" id="optGauge" viewBox="0 0 200 200"></svg></div>
    <div style="flex:1;min-width:0"><div class="eyebrow">Resultado</div><h2>${r.label ? esc(r.label.text) : '—'}</h2>
    <p class="muted">${nHigh ? `${nHigh} de prioridad alta, ${nMed} de prioridad media.` : nMed ? `${nMed} de prioridad media. Nada urgente.` : 'Sin problemas detectados.'}</p>
    <div class="parts">${partsHtml(r)}</div>${basisHtml(r)}${r.hiddenCount ? `<div class="basis">${r.hiddenCount} recomendación(es) descartada(s). <a href="#" data-go="alerts">Ver descartadas</a></div>` : ''}</div></div>`;
  Charts.gauge($('#optGauge'), r.score);
  renderRecs($('#optRecs'), r.recommendations);
}
$('#runOptimize').onclick = (e) => runOptimize(e.currentTarget);

// ---------- CANALES ----------
async function scan() { await busy($('#rescan'), async () => { S.analysis = await senal.scan(); renderChannels(); }); }
$('#rescan').onclick = scan;
$('#bandSeg').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.band = b.dataset.band; $$('#bandSeg button').forEach((x) => x.classList.toggle('on', x === b)); renderChannels(); };

function renderChannels() {
  const A = S.analysis; if (!A) return;
  const warn = $('#scanWarn'); warn.hidden = !A.warning; warn.textContent = A.warning || '';
  const B = A.bands[S.band];
  Charts.spectrum($('#spectrum'), A, S.band);
  $('#specInfo').textContent = `${B.neighbors} redes vecinas · ${ago(new Date(A.at).getTime())}`;
  const list = S.band === '2.4' ? B.channels : B.channels.filter((c) => [36, 40, 44, 48, 52, 56, 60, 64, 100, 108, 116, 124, 132, 140, 149, 153, 157, 161, 165].includes(c.channel));
  $('#chScores').innerHTML = list.map((c) => {
    const cur = B.own && B.ownChannels.includes(c.channel); const best = B.best && B.best.channel === c.channel;
    const dim = (S.band === '2.4' && ![1, 6, 11].includes(c.channel)) || (c.dfs && !(S.settings && S.settings.allowDfs));
    return `<div class="ch-col${cur ? ' cur' : ''}${best ? ' best' : ''}" title="Canal ${c.channel}: ${c.score}/100, ${c.networks} redes solapadas${c.dfs ? ', DFS' : ''}${cur ? ' (actual)' : ''}${best ? ' (recomendado)' : ''}"><span>${c.score}</span><div class="barv" style="height:${Math.max(3, c.score)}%;background:${scoreColor(c.score)};opacity:${dim ? 0.35 : 1}"></div><b>${c.channel}</b></div>`;
  }).join('');
  const own = B.own;
  $('#chReco').innerHTML = !own
    ? `<p class="muted">Tu red no es visible en ${S.band} GHz desde este equipo.${B.best ? ` Canal sugerido: <b>${B.best.channel}</b>.` : ''}</p>`
    : `<div class="muted small">Canal recomendado</div><div class="reco-big"><span class="num">${B.best.channel}</span><span class="muted">${B.best.score}/100</span></div>
       <div class="kv"><span>Canal actual</span><span>${own.channel} · ${B.current ? B.current.score : '—'}/100</span><span>Ancho de canal</span><span>${own.width} MHz</span></div>
       <div class="tips">${B.tips.map((t) => `<div class="tip ${t.level}">${esc(t.text)}</div>`).join('')}</div>
       ${B.best.channel !== own.channel ? '<button class="btn primary" data-go="router">Aplicar en el módem</button>' : ''}`;
  $('#chSummary').innerHTML = [
    ['Redes vecinas', B.neighbors], ['En el mismo canal', B.current ? B.current.cochannel : '—'], ['Interferencia recibida', B.current ? `${B.current.interferenceDbm} dBm` : '—'],
    ['Puntos de acceso propios', B.ownAps ? B.ownAps.length : 0], ['Canales en uso', (B.ownChannels || []).join(', ') || '—'],
  ].map(([k, v]) => `<span>${k}</span><span>${esc(v)}</span>`).join('');
  const nets = A.networks.filter((n) => n.band === S.band).sort((a, b) => Number(b.own) - Number(a.own) || b.rssi - a.rssi);
  $('#netCount').textContent = nets.length;
  $('#netTable').innerHTML = '<tr><th>Red</th><th>BSSID</th><th>Señal</th><th>Canal</th><th>Ancho</th><th>Seguridad</th><th>Estándar</th><th>Carga</th></tr>' + nets.map((n) => `
    <tr class="${n.own ? 'own' : ''}"><td>${esc(n.ssid || '(oculta)')}${n.own ? ' <span class="tag me">Propia</span>' : ''}</td><td class="mono">${n.bssid}</td>
    <td><span class="sig"><i><u style="width:${Math.max(4, Math.min(100, (n.rssi + 95) * 1.8))}%;background:${sigColor(n.rssi)}"></u></i>${n.rssi} dBm</span></td>
    <td>${n.channel}</td><td>${n.width} MHz</td><td>${n.security === 'Abierta' ? '<span class="tag warn">Abierta</span>' : esc(n.security)}</td>
    <td>${n.wifi7 ? 'WiFi 7' : n.wifi6 ? 'WiFi 6' : n.phy === '802.11ac' ? 'WiFi 5' : n.phy === '802.11n' ? 'WiFi 4' : esc(n.phy)}</td>
    <td>${n.utilization != null ? `${n.utilization}%` : '<span class="muted">—</span>'}</td></tr>`).join('');
}

// ---------- DISPOSITIVOS ----------
async function scanDevices() { await busy($('#devScan'), async () => { S.devices = await senal.devices.scan(); renderDevices(); renderHomeDevices(); }); }
$('#devScan').onclick = scanDevices;
$('#devFilter').oninput = renderDevices;
const devTitle = (d) => d.alias || d.name || (d.isSelf ? 'Este equipo' : d.isGateway ? 'Router' : d.vendor ? d.vendor : 'Sin nombre');
function renderDevices() {
  if (!S.devices) return;
  const q = $('#devFilter').value.trim().toLowerCase();
  const all = S.devices.devices;
  const list = all.filter((d) => !q || `${devTitle(d)} ${d.model || ''} ${d.vendor} ${d.ip} ${d.mac} ${TYPE_NAMES[d.type]}`.toLowerCase().includes(q));
  const on = all.filter((d) => d.online);
  $('#devStats').innerHTML = [[on.length, 'en línea'], [on.filter((d) => d.isNew && !d.trusted).length, 'nuevos'], [all.length - on.length, 'desconectados']].map(([n, t]) => `<div class="stat"><b>${n}</b><span>${t}</span></div>`).join('');
  $('#devSub').textContent = `${S.devices.scanned} direcciones revisadas ${ago(S.devices.at)}.${S.devices.learning ? ' Durante las primeras 12 horas no se marcan dispositivos como nuevos.' : ''}`;
  const row = (d) => {
    const ic = d.type === 'router' ? 'router' : window.ICONS[d.type] ? d.type : 'unknown';
    const tags = [d.isSelf && '<span class="tag me">Este equipo</span>', d.isGateway && '<span class="tag gw">Puerta de enlace</span>', d.isNew && !d.trusted && '<span class="tag new">Nuevo</span>'].filter(Boolean).join(' ');
    return `<tr class="${d.online ? '' : 'off'}"><td><div class="name">${icon(ic)}<span>${esc(devTitle(d))}</span>${tags}</div></td><td>${TYPE_NAMES[d.type] || TYPE_NAMES.unknown}</td><td>${esc(d.model || '—')}</td><td>${esc(d.ip || '—')}</td>
      <td class="mono">${d.mac}${d.randomized ? ' <span class="tag" title="Dirección aleatoria que usan teléfonos y equipos recientes por privacidad">privada</span>' : ''}</td><td>${esc(d.vendor || '—')}</td>
      <td>${d.online ? 'En línea' : ago(d.lastSeen)}</td><td style="text-align:right"><button class="icon-btn" data-mac="${d.mac}" title="Editar">${icon('edit')}</button></td></tr>`;
  };
  $('#devGrid').innerHTML = list.length ? `<table class="table"><tr><th>Nombre</th><th>Tipo</th><th>Modelo</th><th>IP</th><th>MAC</th><th>Fabricante</th><th>Estado</th><th></th></tr>${list.map(row).join('')}</table>` : '<div class="empty"><p>Sin resultados.</p></div>';
  $$('#devGrid [data-mac]').forEach((b) => { b.onclick = () => editDevice(all.find((d) => d.mac === b.dataset.mac)); });
}
function editDevice(d) {
  modal(`<h3>Editar dispositivo</h3><label class="field">Nombre<input class="input" id="mName" value="${esc(d.alias || d.name || '')}" placeholder="Celular de Ana" /></label>
    <label class="field">Tipo<select class="input" id="mType">${Object.entries(TYPE_NAMES).filter(([k]) => k !== 'router').map(([k, v]) => `<option value="${k}" ${k === d.type ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <p class="muted small">${esc(d.vendor || 'Fabricante desconocido')} · ${d.mac}</p>
    <div class="modal-actions"><button class="btn danger" data-del style="margin-right:auto">Olvidar</button><button class="btn" data-x>Cancelar</button><button class="btn primary" data-ok>Guardar</button></div>`, (box, close) => {
    box.querySelector('[data-x]').onclick = close;
    box.querySelector('[data-ok]').onclick = async () => {
      const name = box.querySelector('#mName').value.trim(); const type = box.querySelector('#mType').value;
      await senal.devices.rename(d.mac, name, type);
      Object.assign(d, { alias: name || null, type, trusted: true, isNew: false });
      close(); renderDevices(); renderHomeDevices();
    };
    box.querySelector('[data-del]').onclick = async () => { await senal.devices.forget(d.mac); S.devices.devices = S.devices.devices.filter((x) => x.mac !== d.mac || x.online); close(); renderDevices(); };
  });
}

// ---------- VELOCIDAD ----------
Charts.speedGauge($('#speedGauge'), 0);
$('#speedRun').onclick = (e) => busy(e.currentTarget, async () => {
  for (const id of ['spDown', 'spUp', 'spPing', 'spJit']) $(`#${id}`).textContent = '—';
  $('#spPlan').replaceChildren();
  Charts.speedGauge($('#speedGauge'), 0);
  $('#speedPhase').textContent = 'Preparando la medición';
  S.speedFailed = false;
  let r;
  try {
    r = await senal.speed.run();
  } catch (error) {
    S.speedFailed = true;
    $('#speedPhase').textContent = 'Prueba incompleta';
    for (const id of ['spDown', 'spUp', 'spPing', 'spJit']) $(`#${id}`).textContent = '—';
    Charts.speedGauge($('#speedGauge'), 0);
    $('#spPlan').textContent = error.message;
    return;
  }
  showSpeed(r);
  await loadSpeedHistory();
});
function showSpeed(r) {
  $('#spDown').textContent = r.download; $('#spUp').textContent = r.upload; $('#spPing').textContent = r.ping ?? '—'; $('#spJit').textContent = r.jitter ?? '—';
  $('#speedPhase').textContent = `Medición de ${ago(r.at)} · servidor ${r.server}`;
  Charts.speedGauge($('#speedGauge'), r.download);
  const plan = S.settings && S.settings.planMbps;
  $('#spPlan').innerHTML = plan ? `<div class="muted small">${Math.round((r.download / plan) * 100)}% del plan contratado (${plan} Mbps)</div><div class="plan-bar"><i style="width:${Math.min(100, (r.download / plan) * 100)}%"></i></div>`
    : '<div class="muted small">Indica la velocidad contratada en <a href="#" data-go="settings">Ajustes</a> para compararla.</div>';
}

const tiposMedicion = { lan: 'Ethernet', wifi: 'WiFi' };
function nombreMedicion(r) {
  const con = r.connection;
  const red = con?.type === 'wifi' ? [con.ssid, con.band && `${con.band} GHz`, con.channel && `canal ${con.channel}`].filter(Boolean).join(' · ')
    : tiposMedicion[con?.type] || 'Red sin identificar';
  return `${new Date(r.at).toLocaleString('es-MX')} · ${red} · ${r.download} Mbps`;
}

function renderComparison() {
  const antes = S.speedManual.find(r => String(r.at) === $('#speedBefore').value);
  const despues = S.speedManual.find(r => String(r.at) === $('#speedAfter').value);
  const info = $('#speedCompareNote');
  const table = $('#speedCompareTable');
  table.hidden = true;
  if (!antes || !despues || antes.at >= despues.at) {
    info.textContent = 'Elige dos mediciones con la más antigua en «Antes».';
    return;
  }
  if (antes.connection.key !== despues.connection.key) {
    info.textContent = 'Elige mediciones de la misma red y tipo de conexión.';
    return;
  }
  const metrics = [['Descarga', 'download', 'Mbps'], ['Subida', 'upload', 'Mbps'], ['Ping', 'ping', 'ms'], ['Variación', 'jitter', 'ms']];
  const format = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 });
  $('#speedCompareRows').innerHTML = metrics.map(([title, key, unit]) => {
    const a = antes[key], b = despues[key];
    const delta = Math.round((b - a) * 10) / 10;
    const fmt = v => Number.isFinite(v) ? `${format.format(v)} ${unit}` : '—';
    const change = Number.isFinite(a) && Number.isFinite(b) ? `${delta > 0 ? '+' : ''}${fmt(delta)}` : '—';
    return `<tr><th scope="row">${title}</th><td>${fmt(a)}</td><td>${fmt(b)}</td><td>${change}</td></tr>`;
  }).join('');
  table.hidden = false;
  info.textContent = 'Para comparar un cambio de canal, mide desde el mismo lugar.';
}

async function loadSpeedHistory() {
  S.speedHist = await senal.speed.history();
  Charts.speedHistory($('#speedHist'), S.speedHist);
  Charts.speedByHour($('#speedHours'), S.speedHist.filter(r => r.auto));
  $('#speedHistNote').textContent = S.speedHist.length ? 'Azul: descarga · Gris: subida (Mbps)' : '';
  if (S.speedHist[0] && !S.speedFailed && !$('#speedRun').disabled && $('#spDown').textContent === '—') showSpeed(S.speedHist[0]);
  S.speedManual = S.speedHist.filter(r => !r.auto && r.source !== 'diagnostico' && r.connection?.key);
  const previous = $('#speedBefore').value, latest = $('#speedAfter').value;
  const controls = $('#speedCompare');
  controls.hidden = S.speedManual.length < 2;
  if (controls.hidden) {
    $('#speedCompareTable').hidden = true;
    $('#speedCompareNote').textContent = 'Guarda dos mediciones manuales desde la misma red para comparar.';
    return;
  }
  for (const select of [$('#speedBefore'), $('#speedAfter')]) {
    select.replaceChildren(...S.speedManual.map(r => new Option(nombreMedicion(r), r.at)));
    select.onchange = renderComparison;
  }
  const recent = S.speedManual[0];
  const prior = S.speedManual.find(r => r.at < recent.at && r.connection.key === recent.connection.key) || S.speedManual[1];
  $('#speedBefore').value = S.speedManual.some(r => String(r.at) === previous) ? previous : prior.at;
  $('#speedAfter').value = S.speedManual.some(r => String(r.at) === latest) ? latest : recent.at;
  renderComparison();
}

// ---------- MÓDEM ----------
async function detectRouter() {
  await busy($('#detectRouter'), async () => {
    S.router = await senal.router.detect();
    renderRouter(); renderTopo();
    if (S.router.saved && !S.conn) { try { S.conn = await senal.router.reconnect(); renderRouter(); } catch { /* credenciales guardadas ya no sirven */ } }
  });
}
$('#detectRouter').onclick = detectRouter;
function recommended() {
  const A = S.analysis; if (!A) return null;
  const b24 = A.bands['2.4']; const b5 = A.bands['5'];
  return {
    ch24: b24.best && b24.best.channel, ch5: b5.best && b5.best.channel,
    width24: b24.own && b24.own.width >= 40 && b24.neighbors >= 4 ? 20 : null,
    cur24: b24.own && b24.own.channel, cur5: b5.own && b5.own.channel, q24: b24.current && b24.current.score, q5: b5.current && b5.current.score,
  };
}
function renderRouter() {
  const R = S.router; if (!R) return;
  const card = (d, key) => {
    const up = d.upnp;
    const kv = [['Dirección', d.ip], ['Fabricante', d.vendor.name], d.vendor.isps && ['Proveedores', d.vendor.isps], up && up.uptimeSeconds && ['Tiempo encendido', `${Math.floor(up.uptimeSeconds / 86400)} d ${Math.floor((up.uptimeSeconds % 86400) / 3600)} h`],
      up && up.externalIp && ['IP pública', up.externalIp]].filter(Boolean);
    return `<div class="card click rcard${S.target === key ? ' selected' : ''}" data-target="${key}">
      <div class="bubble">${icon(key === 'isp' ? 'isp' : 'router')}</div><div style="flex:1;min-width:0"><div class="eyebrow">${key === 'isp' ? 'Módem del proveedor' : 'Router principal'}</div>
      <div class="big" style="margin:0 0 8px">${esc(d.model || d.vendor.name)}</div><div class="kv">${kv.map(([k, v]) => `<span>${k}</span><span>${esc(v)}</span>`).join('')}</div></div></div>`;
  };
  $('#routerCards').innerHTML = card(R.main, 'main') + (R.isp ? card(R.isp, 'isp') : '<div class="card"><div class="eyebrow">Topología</div><p class="muted" style="margin-top:6px">El router se conecta directamente a internet. No hay doble NAT.</p></div>');
  $$('#routerCards [data-target]').forEach((c) => { c.onclick = () => { S.target = c.dataset.target; renderRouter(); }; });
  renderMethod(); renderRouterReco();
}
function renderRouterReco() {
  const r = recommended();
  $('#routerReco').innerHTML = '<div class="card-title">Valores recomendados</div>' + (!r ? '<p class="muted">Se calculan a partir del escaneo de canales.</p><button class="btn" style="margin-top:10px" id="recoScan">Escanear ahora</button>' : `
    <div class="reco-list">
      <div class="reco-item"><span>Canal 2.4 GHz<div class="muted small">Actual: ${r.cur24 ?? '—'}${r.q24 != null ? ` · ${r.q24}/100` : ''}</div></span><b>${r.ch24 ?? '—'}</b></div>
      <div class="reco-item"><span>Canal 5 GHz<div class="muted small">Actual: ${r.cur5 ?? '—'}${r.q5 != null ? ` · ${r.q5}/100` : ''}</div></span><b>${r.ch5 ?? '—'}</b></div>
      <div class="reco-item"><span>Ancho de canal 2.4 GHz</span><b>${r.width24 ? '20 MHz' : 'Sin cambio'}</b></div>
      <div class="reco-item"><span>Seguridad</span><b>WPA2-AES o WPA3</b></div>
    </div><p class="muted small" style="margin-top:10px">Calculado con las ${S.analysis.networks.length} redes visibles desde este equipo. Puede variar si el módem está en otra habitación.</p>`);
  const b = $('#recoScan'); if (b) b.onclick = async () => { await scan(); renderRouterReco(); };
}
function renderMethod() {
  const R = S.router; const d = S.target === 'isp' && R.isp ? R.isp : R.main; const v = d.vendor; const el = $('#routerMethod');
  const steps = `<ol class="howto">
      <li><div>Abre el panel del módem e inicia sesión. <span class="muted">${esc(v.loginHint)}</span></div></li>
      <li><div>Ve a <span class="path">${esc(v.channelPath)}</span></div></li>
      <li><div><b>Resaltar campos</b> marca el canal, el ancho de canal y la contraseña en la página.</div></li>
      <li><div><b>Rellenar valores</b> escribe los recomendados. Revisa y pulsa Guardar en el módem.</div></li></ol>`;
  const assistButtons = `<div class="row wrap"><button class="btn primary" id="admOpen">${icon('external')}Abrir panel del módem</button><button class="btn" id="admHi" ${S.adminOpen ? '' : 'disabled'}>Resaltar campos</button><button class="btn" id="admFill" ${S.adminOpen ? '' : 'disabled'}>Rellenar valores</button></div><div class="muted small" id="admRes" style="margin-top:10px"></div>`;
  let html = `<div class="card-title">Aplicar cambios · ${esc(v.name)}</div>`;
  if (S.conn && S.conn.kind === 'huawei') {
    html += `<p class="muted" style="margin-bottom:8px">Sesión iniciada en el módem (conector experimental). ${S.conn.clients != null ? `El módem reporta ${S.conn.clients} dispositivo(s); sus nombres se usarán en la pantalla Dispositivos.` : ''}</p>
      <div class="tip warn">El cambio directo de canal y contraseña aún no está disponible para este firmware. Guarda el diagnóstico (solo estructura de las páginas, sin contraseñas ni nombres de red) para poder completarlo, y mientras tanto usa el asistente.</div>
      <div class="row" style="margin:10px 0 14px"><button class="btn" id="hwDiag">Guardar diagnóstico</button></div>` + steps + assistButtons;
  } else if (S.conn) {
    html += `<p class="muted small" style="margin-bottom:6px">Conexión directa (${S.conn.kind === 'openwrt' ? 'OpenWrt' : 'TR-064'}). Los equipos pueden desconectarse unos segundos al aplicar.</p>` +
      S.conn.wifi.map((r) => `<div class="radio-row"><b>${r.band} GHz</b><span class="muted">${esc((r.networks || []).map((n) => n.ssid).join(', ') || r.ssid || '')}</span><select class="input" data-band="${r.band}">${channelOptions(r.band, r.channel)}</select><button class="btn sm primary" data-setch="${r.band}">Aplicar</button></div>`).join('');
  } else if (v.connector === 'app') {
    html += `<p class="muted">Este equipo solo permite cambiar canal y contraseña desde la app del fabricante.</p>
      <ol class="howto"><li><div>Canal: <span class="path">${esc(v.channelPath)}</span></div></li><li><div>Contraseña: <span class="path">${esc(v.passwordPath)}</span></div></li><li><div>Vuelve a escanear en Canales para comprobar el resultado.</div></li></ol>
      ${R.isp ? `<div class="tip warn">Hay además un módem del proveedor (${esc(R.isp.vendor.name)}). Si su WiFi sigue activo, interfiere con esta red. Selecciona su tarjeta para desactivarlo o cambiarle el canal.</div>` : ''}`;
  } else if (v.connector === 'openwrt' || v.connector === 'tr064') {
    html += loginForm(v.connector, d.ip) + `<details style="margin-top:14px"><summary>Usar su página web</summary>${steps}${assistButtons}</details>`;
  } else {
    html += steps + assistButtons + `<details style="margin-top:14px"><summary>Conexión directa${v.direct === 'huawei' ? ' (Huawei, experimental)' : ' (OpenWrt / TR-064)'}</summary>${loginForm(v.direct || 'openwrt', d.ip, true)}</details>`;
  }
  el.innerHTML = html;
  const open = $('#admOpen'); if (open) open.onclick = () => busy(open, async () => { await senal.admin.open(d.adminUrl || `http://${d.ip}/`); S.adminOpen = true; renderMethod(); });
  const hi = $('#admHi'); if (hi) hi.onclick = () => busy(hi, async () => showAssist(await senal.admin.assist('highlight', recommended() || {})));
  const fill = $('#admFill'); if (fill) fill.onclick = () => busy(fill, async () => showAssist(await senal.admin.assist('apply', recommended() || {}), true));
  const dg = $('#hwDiag'); if (dg) dg.onclick = () => busy(dg, async () => { const r = await senal.router.diagnose(); toast(`Diagnóstico guardado en ${r.file}`, false, 9000); });
  const lf = $('#loginForm'); if (lf) lf.onsubmit = (e) => { e.preventDefault(); connectDirect(lf); };
  $$('[data-setch]').forEach((b) => { b.onclick = () => busy(b, async () => {
    const band = b.dataset.setch; const ch = el.querySelector(`select[data-band="${band}"]`).value;
    if (!(await confirmBox(`Cambiar canal de ${band} GHz`, `Se aplicará el canal <b>${esc(ch)}</b>. Los dispositivos pueden desconectarse unos segundos.`, 'Aplicar'))) return;
    const r = recommended(); await senal.router.setChannel(band, ch === 'auto' ? 'auto' : Number(ch), band === '2.4' && r && r.width24 ? 20 : undefined);
    toast(`Canal de ${band} GHz cambiado a ${ch}. Vuelve a escanear en 30 segundos.`, false, 6000);
    S.conn.wifi = await senal.router.wifi(); renderMethod();
  }); });
}
function channelOptions(band, cur) {
  const r = recommended() || {}; const best = band === '2.4' ? r.ch24 : r.ch5;
  const chans = band === '2.4' ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165];
  return `<option value="auto" ${cur === 'auto' ? 'selected' : ''}>Automático</option>` + chans.map((c) => `<option value="${c}" ${String(c) === String(best ?? cur) ? 'selected' : ''}>${c}${c === best ? ' (recomendado)' : ''}${String(c) === String(cur) ? ' (actual)' : ''}</option>`).join('');
}
function loginForm(kind, host, chooseKind = false) {
  return `<form id="loginForm" style="display:grid;gap:8px;margin-top:8px">
    ${chooseKind ? `<label class="field" style="margin:0">Protocolo<select class="input" name="kind">${[['huawei', 'Huawei ONT (experimental)'], ['openwrt', 'OpenWrt (ubus)'], ['tr064', 'TR-064']].map(([k, t]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : `<input type="hidden" name="kind" value="${kind}"/>`}
    <div class="row"><input class="input grow" name="host" value="${esc(host)}" placeholder="Dirección IP"/><input class="input grow" name="user" value="${kind === 'openwrt' ? 'root' : ''}" placeholder="Usuario"/></div>
    <input class="input" name="password" type="password" placeholder="Contraseña de administrador" required/>
    <label class="toggle"><input type="checkbox" name="remember"/><span></span>Recordar en este equipo (cifrada)</label>
    <div><button class="btn primary" type="submit">Conectar</button></div></form>`;
}
async function connectDirect(form) {
  const f = new FormData(form);
  await busy(form.querySelector('button[type=submit]'), async () => {
    S.conn = await senal.router.connect({ kind: f.get('kind'), host: f.get('host'), user: f.get('user'), password: f.get('password'), remember: !!f.get('remember') });
    renderMethod();
  });
}
function showAssist(r, applied = false) {
  const found = [r.channel24 && 'canal 2.4 GHz', r.channel5 && 'canal 5 GHz', r.width && 'ancho de canal', r.password && 'contraseña'].filter(Boolean);
  $('#admRes').textContent = !found.length
    ? 'No hay campos de WiFi en la pantalla actual del módem. Abre la sección WLAN o WiFi e inténtalo de nuevo.'
    : `Campos encontrados: ${found.join(', ')}.` + (applied ? (r.applied.length ? ` Cambios escritos: ${r.applied.join('; ')}. Falta pulsar Guardar en el módem.` : ' No había valores que cambiar en esta pantalla.') : '');
}

// contraseña
const WORDS = ['Luna', 'Cactus', 'Rio', 'Mango', 'Tigre', 'Nube', 'Volcan', 'Jaguar', 'Coral', 'Cometa', 'Lago', 'Canela', 'Faro', 'Puma', 'Selva', 'Trueno', 'Brisa', 'Halcon', 'Olivo', 'Nopal', 'Maiz', 'Cielo', 'Roble', 'Delfin', 'Piedra', 'Aurora', 'Salvia', 'Cobre', 'Ambar', 'Quetzal'];
function genPassword() { const r = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n; return `${WORDS[r(30)]}-${WORDS[r(30)]}-${WORDS[r(30)]}-${10 + r(90)}`; }
function strength(p) {
  if (!p) return { s: 0, t: '' };
  let pool = 0; if (/[a-z]/.test(p)) pool += 26; if (/[A-Z]/.test(p)) pool += 26; if (/\d/.test(p)) pool += 10; if (/[^a-zA-Z0-9]/.test(p)) pool += 20;
  const bits = p.length * Math.log2(Math.max(pool, 2));
  if (p.length < 8) return { s: 10, t: 'Mínimo 8 caracteres', c: 'var(--bad)' };
  if (bits < 45) return { s: 35, t: 'Débil', c: 'var(--bad)' };
  if (bits < 65) return { s: 65, t: 'Aceptable', c: 'var(--warn)' };
  return { s: 100, t: 'Fuerte', c: 'var(--ok)' };
}
$('#pwdInput').oninput = () => { const s = strength($('#pwdInput').value); $('#pwdMeter').style.width = `${s.s}%`; $('#pwdMeter').style.background = s.c || 'transparent'; $('#pwdHint').textContent = s.t || ' '; };
$('#pwdGen').onclick = () => { $('#pwdInput').value = genPassword(); $('#pwdInput').oninput(); };
$('#pwdApply').onclick = (e) => busy(e.currentTarget, async () => {
  const p = $('#pwdInput').value;
  if (p.length < 8 || p.length > 63) throw new Error('La contraseña debe tener entre 8 y 63 caracteres.');
  if (S.conn) {
    if (!(await confirmBox('Cambiar contraseña del WiFi', `La nueva contraseña será <b>${esc(p)}</b>. Todos los dispositivos, incluido este si usa WiFi, tendrán que reconectarse.`, 'Cambiar'))) return;
    await senal.router.setPassword('all', p); toast('Contraseña cambiada. Reconecta tus dispositivos.', false, 7000);
  } else if (S.adminOpen) {
    const r = await senal.admin.assist('apply', { password: p });
    if (!r.password) throw new Error('El campo de contraseña WiFi no está en la pantalla actual del módem. Abre la sección de seguridad WLAN.');
    toast('Contraseña escrita en la página del módem. Revísala y pulsa Guardar allí.', false, 7000);
  } else {
    if (!S.router) await detectRouter();
    const d = S.target === 'isp' && S.router.isp ? S.router.isp : S.router.main;
    if (d.vendor.connector === 'app') { toast(`Este equipo se configura desde su app: ${d.vendor.passwordPath}`, false, 8000); return; }
    await senal.admin.open(d.adminUrl || `http://${d.ip}/`); S.adminOpen = true; renderMethod();
    toast(`Inicia sesión, ve a ${d.vendor.passwordPath} y pulsa de nuevo "Aplicar en el módem".`, false, 9000);
  }
});

// ---------- ALERTAS ----------
async function loadAlerts() {
  const [list, dismissed] = await Promise.all([senal.alerts.get(), senal.alerts.dismissed()]);
  $('#alertList').innerHTML = list.map((a, i) => `<div class="alert ${a.level}${a.read ? '' : ' unread'}"><span class="lvl"></span><div><b>${esc(a.title)}</b><div class="muted small">${esc(a.body)}</div></div><time>${ago(a.at)}</time><button class="btn sm ghost" data-dismiss="${i}">Descartar</button></div>`).join('');
  $('#alertEmpty').hidden = list.length > 0;
  $('#alertList').querySelectorAll('[data-dismiss]').forEach((b) => {
    b.onclick = async () => { const a = list[Number(b.dataset.dismiss)]; await senal.alerts.dismiss({ key: a.key, sig: a.sig ?? '', severity: a.level, title: a.title, detail: a.body, source: 'alert' }); loadAlerts(); updateBadge(); };
  });
  renderDismissed(dismissed);
  S.history = await senal.history(); Charts.historyChart($('#histChart'), S.history);
  if (list.some((a) => !a.read)) { await senal.alerts.read(); updateBadge(0); }
}
function renderDismissed(items) {
  $('#dismissedWrap').hidden = !items.length;
  $('#dismissedCount').textContent = items.length ? `(${items.length})` : '';
  const lvl = (s) => ({ high: 'bad', medium: 'warn', low: 'info', ok: 'ok' }[s] || s);
  $('#dismissedList').innerHTML = items.map((d, i) => `<div class="alert dismissed ${lvl(d.severity)}"><span class="lvl"></span><div><b>${esc(d.title || d.key)}</b><div class="muted small">${d.source === 'alert' ? 'Alerta' : 'Recomendación'} descartada ${ago(d.at)}</div></div><span></span><button class="btn sm" data-restore="${i}">Restaurar</button></div>`).join('');
  $('#dismissedList').querySelectorAll('[data-restore]').forEach((b) => {
    b.onclick = async () => {
      await senal.alerts.restore(items[Number(b.dataset.restore)].key);
      const { report } = await senal.lastReport(); if (report) { S.report = { ...(S.report || {}), ...report }; renderHealth(S.report); if ($('#optResult').innerHTML) renderOptResult(S.report); }
      loadAlerts(); updateBadge(); toast('Restaurada.');
    };
  });
}
$('#alertsClear').onclick = async () => { await senal.alerts.clear(); loadAlerts(); };
async function updateBadge(n) {
  if (n == null) n = (await senal.alerts.get()).filter((a) => !a.read).length;
  $('#alertBadge').hidden = !n; $('#alertBadge').textContent = n;
}

// ---------- AJUSTES ----------
const SET_MAP = { setNotifySignal: 'notifySignal', setNotifyOutage: 'notifyOutage', setNotifyLatency: 'notifyLatency', setNotifyNewDevices: 'notifyNewDevices', setNotifyChannel: 'notifyChannel', setRunInBackground: 'runInBackground', setStartWithWindows: 'startWithWindows', setAllowDfs: 'allowDfs', setDiagSpeed: 'diagSpeed' };
async function loadSettings() {
  S.settings = await senal.settings.get();
  for (const [id, k] of Object.entries(SET_MAP)) $(`#${id}`).checked = !!S.settings[k];
  $('#setPlan').value = S.settings.planMbps || ''; $('#setInterval').value = String(S.settings.intervalSec || 60); $('#setTheme').value = S.settings.theme || 'system'; $('#setSpeedEvery').value = String(S.settings.speedEveryHours || 0);
}
const saveSetting = async (patch) => { await senal.settings.set(patch); Object.assign(S.settings, patch); };
for (const [id, k] of Object.entries(SET_MAP)) $(`#${id}`).onchange = (e) => saveSetting({ [k]: e.target.checked });
$('#setPlan').onchange = (e) => saveSetting({ planMbps: Number(e.target.value) || null });
$('#setInterval').onchange = (e) => saveSetting({ intervalSec: Number(e.target.value) });
$('#setSpeedEvery').onchange = (e) => saveSetting({ speedEveryHours: Number(e.target.value) });
$('#setTheme').onchange = async (e) => { await saveSetting({ theme: e.target.value }); applyTheme(e.target.value); };

// ---------- eventos del proceso principal ----------
senal.on((ev) => {
  if (ev.type === 'optimize') { stepState[ev.data.id] = ev.data.status; renderSteps(); }
  else if (ev.type === 'speed') {
    const p = ev.data; const names = { ping: 'Midiendo latencia', download: 'Midiendo descarga', upload: 'Midiendo subida', done: '' };
    $('#speedPhase').textContent = names[p.phase] || '';
    if (p.phase === 'download' && p.mbps != null) { Charts.speedGauge($('#speedGauge'), p.mbps); $('#spDown').textContent = p.mbps.toFixed(1); }
    if (p.phase === 'upload' && p.mbps != null) $('#spUp').textContent = p.mbps.toFixed(1);
  } else if (ev.type === 'navigate') go(ev.data);
  else if (ev.type === 'alert') updateBadge();
  else if (ev.type === 'speed-auto') { if ($('#page-speed').classList.contains('active')) loadSpeedHistory(); }
  else if (ev.type === 'tick') { $('#liveText').textContent = `Última muestra ${new Date(ev.data.t).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false })}`; $('.live .dot').classList.toggle('off', ev.data.inetLoss === 100); }
  else if (ev.type === 'devices') { S.devices = ev.data; renderHomeDevices(); if ($('#page-devices').classList.contains('active')) renderDevices(); }
  else if (ev.type === 'admin') { S.adminOpen = !ev.data.closed; const hi = $('#admHi'); const fi = $('#admFill'); if (hi) hi.disabled = !S.adminOpen; if (fi) fi.disabled = !S.adminOpen; }
});

// ---------- arranque ----------
(async function init() {
  paintIcons(); renderSteps(); Charts.gauge($('#healthGauge'), null);
  S.settings = await senal.settings.get(); applyTheme(S.settings.theme);
  const { report } = await senal.lastReport();
  if (report) { S.report = report; renderHealth(report); } else $('#homeRecs').innerHTML = '<p class="muted small">Aparecerán aquí después del primer diagnóstico.</p>';
  await refreshOverview(); renderTopo(); updateBadge();
  senal.router.detect().then((r) => { S.router = r; renderTopo(); }).catch(() => {});
  refreshTraffic(); setInterval(refreshTraffic, 4000);
  setInterval(refreshOverview, 60000);
})();
