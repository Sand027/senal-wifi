'use strict';
// Calcula la "salud" de la red (0-100) y genera recomendaciones en lenguaje claro.

const clamp = (x) => Math.max(0, Math.min(100, Math.round(x)));

function signalScore(rssi) { return rssi == null ? null : clamp(((rssi + 85) / 40) * 100); } // -45 → 100, -85 → 0
function securityScore(sec) {
  if (!sec) return null;
  if (/WPA3/.test(sec)) return 100; if (/WPA2/.test(sec)) return 85; if (/WPA/.test(sec)) return 40; return 0;
}
function latencyScore(gw, inet) {
  if (!gw && !inet) return null;
  let s = 100;
  if (gw) { s -= Math.max(0, (gw.avg || 0) - 5) * 2; s -= Math.max(0, (gw.jitter || 0) - 3) * 3; s -= (gw.loss || 0) * 4; }
  if (inet) { s -= Math.max(0, (inet.avg || 0) - 40) * 0.6; s -= (inet.loss || 0) * 3; if (inet.loss === 100) s = 0; }
  return clamp(s);
}

const isTelmexHuawei = (isp) => !!isp && ((isp.vendor && isp.vendor.id === 'huawei') || !!isp.telmex);

/** Recomendación de doble NAT según si está mitigado (DMZ/UPnP comprobado) o no. */
function doubleNatRec(s) {
  const nat = s.nat || null;
  const isp = s.router && s.router.isp;
  const mainIp = s.router && s.router.main ? s.router.main.ip : 'tu router';
  const modem = s.trace.upstreamModem || (isp && isp.ip) || 'el módem del proveedor';
  const ispName = isp && isp.model ? `${isp.telmex ? 'Telmex ' : ''}${isp.model}` : (isTelmexHuawei(isp) ? 'Telmex / Huawei' : 'del proveedor');
  if (nat && nat.status === 'mitigated') {
    return { id: 'double-nat', sig: 'mitigated', severity: 'ok', icon: 'router', title: 'Doble NAT mitigado (DMZ/UPnP)',
      detail: `Tu router está detrás del módem ${ispName} (${modem}), pero ${nat.method === 'hairpin' ? 'el módem reenvía tu IP pública hacia tu router' : 'un servidor externo llegó hasta tu router a través del módem'}: la DMZ funciona. Juegos en línea, llamadas y UPnP se comportan como con un solo router. No hace falta hacer nada.` };
  }
  let how;
  if (isTelmexHuawei(isp)) {
    how = `En los módems Telmex/Huawei el usuario no puede activar el modo puente (bridge); lo recomendable es la DMZ hacia tu router. Cómo: entra a http://${modem} con el usuario y la contraseña de la etiqueta del módem › Reglas de reenvío (Forward Rules) › Configuración de DMZ › elige la conexión de INTERNET › activa la DMZ y escribe la IP WAN de tu router (la IP de Internet que muestra la app o la página de tu router). Luego, en LAN › DHCP estático, reserva esa IP para la MAC de tu router para que la DMZ no se rompa tras un reinicio, y apaga el WiFi del módem si no lo usas.`;
  } else {
    how = 'Lo ideal es poner el módem del proveedor en modo puente (bridge). Si no se puede, activa en él la DMZ apuntando a la IP WAN de tu router, o usa tu router en modo punto de acceso.';
  }
  if (nat && nat.status === 'unmitigated') {
    return { id: 'double-nat', sig: 'unmitigated', severity: 'medium', icon: 'router', title: 'Doble NAT (sin mitigar)', action: { type: 'nat' },
      detail: `Tu router (${mainIp}) está detrás del módem ${ispName} (${modem}) y desde internet no se llega a él: los juegos en línea pueden marcar NAT estricta y algunas llamadas fallan. ${how}` };
  }
  const why = nat && nat.reason ? ` No se pudo comprobar si hay DMZ: ${nat.reason}` : '';
  return { id: 'double-nat', sig: 'unknown', severity: 'low', icon: 'router', title: 'Doble NAT (sin comprobar)', action: { type: 'nat' },
    detail: `Tu router (${mainIp}) está detrás del módem ${ispName} (${modem}).${why} Si ya configuraste la DMZ, no hace falta nada más. ${how}` };
}

function label(score) {
  if (score >= 85) return { text: 'Excelente', tone: 'great' };
  if (score >= 70) return { text: 'Buena', tone: 'good' };
  if (score >= 50) return { text: 'Regular', tone: 'fair' };
  return { text: 'Necesita atención', tone: 'bad' };
}

/**
 * @param {object} s estado recolectado
 *  s.link (wifi.status), s.adapter (network primary), s.analysis (channels.analyze),
 *  s.pings {gateway, internet}, s.trace, s.speed, s.planMbps, s.devices, s.dns, s.router,
 *  s.speedError (motivo si la prueba de velocidad no se pudo hacer), s.nat (natcheck.check),
 *  s.channelFindings (channelwatch.evaluate)
 * Cada recomendación lleva key (qué problema es) y sig (huella de la condición) para poder descartarla.
 */
function evaluate(s) {
  const recs = [];
  const parts = {};
  const notes = {};
  const wired = s.adapter && s.adapter.type === 'lan';
  const link = s.link || {};

  // --- Señal ---
  parts.signal = wired ? 100 : signalScore(link.rssi);
  if (!wired && link.rssi != null) {
    if (link.rssi < -75) recs.push({ id: 'weak-signal', severity: 'high', icon: 'signal', title: 'Tu señal es débil', detail: `Recibes ${link.rssi} dBm. Acércate al módem, quita obstáculos (paredes, espejos, peceras, microondas) o agrega un repetidor/mesh a medio camino.` });
    else if (link.rssi < -67) recs.push({ id: 'fair-signal', severity: 'medium', icon: 'signal', title: 'Señal mejorable', detail: `Recibes ${link.rssi} dBm. Para video y juegos lo ideal es mejor que -65 dBm. Elevar el módem y alejarlo de rincones ayuda bastante.` });
  }
  // Banda: en 2.4 GHz con buena señal y existiendo red propia en 5 GHz → sugerir 5 GHz
  if (!wired && link.band === '2.4' && link.rssi > -62 && s.analysis && s.analysis.bands['5'].own)
    recs.push({ id: 'use-5ghz', severity: 'medium', icon: 'band', title: 'Conéctate a 5 GHz', detail: 'Estás en 2.4 GHz aunque tienes buena señal. La banda de 5 GHz es varias veces más rápida y tiene menos interferencia a corta distancia.' });

  // --- Canales ---
  if (s.analysis) {
    const qs = [];
    const findings = s.channelFindings || [];
    for (const b of ['2.4', '5']) {
      const band = s.analysis.bands[b];
      if (band.quality != null) qs.push(band.quality);
      // "Fija el canal" ya cubre el cambio de canal y el solapamiento en esta banda
      const fixed = findings.some((f) => f.action && f.action.type === 'channel' && f.action.band === b);
      for (const t of band.tips) {
        if (t.level === 'action' && !fixed) recs.push({ id: `channel-${b}`, sig: `${t.channel}`, severity: band.quality < 45 ? 'high' : 'medium', icon: 'channel', title: `Cambia el canal de ${b} GHz al ${t.channel}`, detail: t.text, action: { type: 'channel', band: b, channel: t.channel } });
        else if (t.level === 'warn' && !(t.kind === 'overlap' && (fixed || band.tips.some((x) => x.level === 'action')))) recs.push({ id: `warn-${b}-${t.kind || 'tip'}`, sig: t.kind || '', severity: 'medium', icon: 'channel', title: t.title || `Ajuste recomendado en ${b} GHz`, detail: t.text, action: /20 MHz/.test(t.text) ? { type: 'width', band: b, width: 20 } : undefined });
      }
    }
    for (const f of findings) recs.push({ id: f.key, sig: f.sig, severity: f.severity, icon: f.icon || 'channel', title: f.title, detail: f.detail, action: f.action });
    const own = link.band && s.analysis.bands[link.band] ? s.analysis.bands[link.band].quality : null;
    parts.channel = own != null ? own : (qs.length ? Math.round(qs.reduce((a, b) => a + b, 0) / qs.length) : null);
  }

  // --- Latencia / estabilidad ---
  const gw = s.pings && s.pings.gateway; const inet = s.pings && s.pings.internet;
  parts.latency = latencyScore(gw, inet);
  if (gw && (gw.loss >= 3 || gw.avg > 20 || gw.jitter > 12))
    recs.push({ id: 'local-latency', severity: gw.loss >= 10 ? 'high' : 'medium', icon: 'pulse', title: 'Tu WiFi tiene retrasos dentro de casa', detail: `Hasta el módem: ${gw.avg ?? '—'} ms promedio, variación ${gw.jitter} ms, ${gw.loss}% de paquetes perdidos. Esto suele ser interferencia o señal débil, no tu proveedor.` });
  if (inet && gw && inet.loss < 100 && gw.loss < 3 && gw.avg <= 20 && (inet.avg > 80 || inet.loss >= 3))
    recs.push({ id: 'isp-latency', severity: 'medium', icon: 'globe', title: 'El retraso aparece fuera de tu red local', detail: `Dentro de casa todo va bien (${gw.avg} ms), pero hacia internet hay ${inet.avg} ms y ${inet.loss}% de pérdida. Si persiste, repórtalo a tu proveedor con estos datos.` });
  if (inet && inet.loss === 100)
    recs.push({ id: 'no-internet', severity: 'high', icon: 'globe', title: 'El destino de prueba no responde', detail: 'El ping exterior no recibió respuesta. Prueba abrir un sitio web y comprueba el enlace con el módem antes de reiniciar el equipo.' });

  // --- Velocidad ---
  const speed = s.speed && s.speed.download > 0 ? s.speed : null; // una medición en 0 es una falla, no un dato
  if (!speed) notes.speed = s.speedError || 'Sin prueba de velocidad reciente';
  if (speed && s.planMbps) {
    const ratio = speed.download / s.planMbps;
    parts.speed = clamp(ratio * 100 / 0.85); // 85 % del plan ya cuenta como 100
    if (ratio < 0.5) recs.push({ id: 'slow-speed', severity: 'high', icon: 'speed', title: 'Recibes mucho menos de lo contratado', detail: `Mediste ${speed.download} Mbps de ${s.planMbps} Mbps (${Math.round(ratio * 100)}%). Prueba conectado por cable: si por cable sí llega, el cuello de botella es el WiFi; si no, es el servicio.` });
  } else if (speed) {
    parts.speed = clamp((speed.download / 100) * 100);
  }
  if (!wired && link.rxRate && speed && speed.download > link.rxRate * 0.7)
    recs.push({ id: 'link-limit', severity: 'low', icon: 'speed', title: 'Tu adaptador WiFi es el límite', detail: `La conexión de tu equipo al módem es de ${link.rxRate} Mbps y ya la estás aprovechando casi toda.` });

  // --- Seguridad ---
  parts.security = securityScore(link.security);
  if (link.security && parts.security < 85) recs.push({ id: 'security', sig: link.security, severity: 'high', icon: 'shield', title: 'Tu red no está bien protegida', detail: `Usa ${link.security}. Cambia la seguridad a WPA2-AES o WPA3 y pon una contraseña larga.`, action: { type: 'password' } });

  // --- Topología / módem ---
  if (s.trace && s.trace.doubleNat) recs.push(doubleNatRec(s));
  if (s.trace && s.trace.doubleNat && s.analysis) {
    const loud = s.analysis.networks.filter((n) => !n.own && !n.hidden && n.rssi > -55).sort((a, b) => b.rssi - a.rssi)[0];
    if (loud) recs.push({ id: 'isp-wifi', sig: loud.bssid, severity: 'medium', icon: 'router', title: `¿"${loud.ssid}" es el WiFi de tu módem del proveedor?`, detail: `Se recibe muy fuerte (${loud.rssi} dBm, canal ${loud.channel}). Si es de tu módem del proveedor y ya usas tu propio router, apágalo: compite con tu red y le resta velocidad.` });
  }
  const up = s.router && s.router.main && s.router.main.upnp;
  if (up && up.uptimeSeconds > 30 * 86400)
    recs.push({ id: 'restart', severity: 'low', icon: 'restart', title: 'Tu router lleva mucho tiempo encendido', detail: `Lleva ${Math.round(up.uptimeSeconds / 86400)} días sin reiniciarse. Un reinicio mensual libera memoria y suele mejorar la estabilidad.` });

  // --- DNS ---
  if (s.dns && s.dns.length) {
    const cur = s.dns.filter((d) => d.name === 'Tu DNS actual' && d.median != null).sort((a, b) => a.median - b.median)[0];
    const pub = s.dns.filter((d) => d.name !== 'Tu DNS actual' && d.median != null && d.fails === 0).sort((a, b) => a.median - b.median)[0];
    if (cur && pub && cur.median - pub.median > 15 && pub.median < cur.median * 0.7)
      recs.push({ id: 'dns', severity: 'low', icon: 'dns', sig: pub.ip, title: `Un DNS más rápido: ${pub.name}`, detail: `Tu DNS actual responde en ${cur.median} ms y ${pub.name} (${pub.ip}) en ${pub.median} ms. Las páginas empezarían a cargar un poco antes.`, action: { type: 'dns', ip: pub.ip } });
  }

  // --- Dispositivos ---
  if (s.devices) {
    const online = s.devices.filter((d) => d.online);
    const fresh = online.filter((d) => d.isNew && !d.trusted);
    if (fresh.length) recs.push({ id: 'new-devices', sig: fresh.map((d) => d.mac).sort().join(','), severity: 'medium', icon: 'devices', title: `${fresh.length} dispositivo(s) nuevo(s) en tu red`, detail: 'Revisa que los reconozcas. Si alguno no es tuyo, cambia la contraseña del WiFi.', action: { type: 'devices' } });
    if (online.length > 30) recs.push({ id: 'many-devices', severity: 'low', icon: 'devices', title: `${online.length} dispositivos conectados`, detail: 'Con tantos equipos conviene activar QoS en el módem para priorizar videollamadas y juegos, y pasar los dispositivos inteligentes a una red IoT/invitados.' });
  }

  const weights = { signal: 0.28, channel: 0.22, latency: 0.25, speed: 0.15, security: 0.10 };
  let sum = 0; let wsum = 0;
  for (const [k, w] of Object.entries(weights)) if (parts[k] != null) { sum += parts[k] * w; wsum += w; }
  // El puntaje solo usa las métricas disponibles: sus pesos se reparten entre ellas
  const score = wsum ? clamp(sum / wsum) : null;
  const basis = Object.keys(weights).filter((k) => parts[k] != null);
  for (const k of Object.keys(weights)) if (parts[k] == null && !notes[k]) notes[k] = 'Sin datos';
  const order = { high: 0, medium: 1, low: 2, ok: 3 };
  recs.sort((a, b) => order[a.severity] - order[b.severity]);
  if (!recs.some((r) => r.severity !== 'ok')) recs.unshift({ id: 'all-good', severity: 'ok', icon: 'check', title: 'Sin problemas detectados', detail: 'La red funciona dentro de los valores esperados.' });
  for (const r of recs) { r.key = r.key || r.id; if (r.sig == null) r.sig = ''; }
  return { score, label: score != null ? label(score) : null, parts, notes, basis, metrics: { used: basis.length, total: Object.keys(weights).length }, recommendations: recs, wired };
}

module.exports = { evaluate, signalScore, doubleNatRec, isTelmexHuawei };
