// Gráficas SVG sin librerías. Los colores salen de las variables CSS del tema (claro/oscuro).
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const toneColor = (score) => (score == null ? 'var(--muted)' : score >= 70 ? 'var(--ok)' : score >= 50 ? 'var(--warn)' : 'var(--bad)');
  const T = 'font-family:inherit;font-variant-numeric:tabular-nums';
  // Ajusta el viewBox al ancho real del elemento para que el texto no se deforme
  function fit(svg, fallback, h) {
    const w = Math.max(240, Math.round(svg.clientWidth) || fallback);
    const hh = h || Number((svg.getAttribute('viewBox') || '').split(' ')[3]) || 200;
    svg.setAttribute('viewBox', `0 0 ${w} ${hh}`); svg.removeAttribute('preserveAspectRatio');
    return w;
  }

  /** Anillo de calificación 0-100 */
  function gauge(svg, score) {
    const r = 86; const c = 2 * Math.PI * r; const v = score == null ? 0 : score / 100;
    svg.innerHTML = `
      <circle cx="100" cy="100" r="${r}" fill="none" style="stroke:var(--surface-2)" stroke-width="10"/>
      ${v > 0 ? `<circle cx="100" cy="100" r="${r}" fill="none" style="stroke:${toneColor(score)}" stroke-width="10" stroke-dasharray="${c * v} ${c}" transform="rotate(-90 100 100)"/>` : ''}
      <text x="100" y="112" text-anchor="middle" font-size="52" font-weight="600" style="fill:var(--text);${T}">${score == null ? '—' : score}</text>
      <text x="100" y="138" text-anchor="middle" font-size="15" style="fill:var(--muted);${T}">de 100</text>`;
  }

  /** Espectro: cada red ocupa el ancho de su canal; la altura es la señal recibida. */
  function spectrum(svg, analysis, band) {
    const W = fit(svg, 900); const H = 280; const padL = 40; const padB = 26; const padT = 12;
    const is24 = band === '2.4';
    const lo = is24 ? 2400 : 5160; const hi = is24 ? 2490 : 5850;
    const x = (mhz) => padL + ((mhz - lo) / (hi - lo)) * (W - padL - 10);
    const y = (dbm) => padT + ((-30 - dbm) / 70) * (H - padT - padB);
    const chToMhz = (ch) => (ch <= 14 ? 2407 + ch * 5 : 5000 + ch * 5);
    const b = analysis.bands[band];
    const nets = analysis.networks.filter((n) => n.band === band);
    const base = H - padB;
    let out = '';
    if (!is24) out += `<rect x="${x(5250)}" y="${padT}" width="${x(5730) - x(5250)}" height="${base - padT}" style="fill:var(--surface-2)" opacity=".6"/><text x="${x(5730) - 6}" y="${base - 6}" text-anchor="end" font-size="10" style="fill:var(--muted);${T}">Canales DFS</text>`;
    for (const d of [-40, -50, -60, -70, -80, -90]) out += `<line x1="${padL}" x2="${W - 10}" y1="${y(d)}" y2="${y(d)}" style="stroke:var(--border)"/><text x="${padL - 6}" y="${y(d) + 3}" text-anchor="end" font-size="10" style="fill:var(--muted);${T}">${d}</text>`;
    out += `<line x1="${padL}" x2="${W - 10}" y1="${base}" y2="${base}" style="stroke:var(--border-strong)"/>`;
    const ticks = is24 ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] : [36, 44, 52, 60, 100, 108, 116, 124, 132, 140, 149, 157, 165];
    for (const ch of ticks) out += `<text x="${x(chToMhz(ch))}" y="${H - 8}" text-anchor="middle" font-size="11" style="fill:var(--muted);${T}">${ch}</text>`;
    const range = (n) => {
      const w = n.width || 20; let c = n.frequency || chToMhz(n.channel);
      if (is24) { if (w >= 40 && n.htSecondary) c += n.htSecondary === 'arriba' ? 10 : -10; const ww = w >= 40 ? 40 : 22; return [c - ww / 2, c + ww / 2]; }
      if (w >= 80 && n.centerSeg) c = chToMhz(n.centerSeg); else if (w === 40 && n.htSecondary) c += n.htSecondary === 'arriba' ? 10 : -10;
      return [c - w / 2, c + w / 2];
    };
    const sorted = [...nets].sort((a, z) => Number(a.own) - Number(z.own) || a.rssi - z.rssi);
    const labels = [];
    for (const n of sorted) {
      const [a, z] = range(n); const x0 = x(a); const x1 = x(z); const top = y(Math.min(-32, Math.max(-95, n.rssi)));
      const col = n.own ? 'var(--accent)' : 'var(--neighbor)';
      const sl = Math.min(8, (x1 - x0) * 0.12); // flancos del canal (máscara espectral simplificada)
      out += `<path d="M${x0},${base} L${x0 + sl},${top} L${x1 - sl},${top} L${x1},${base}" style="fill:${col};stroke:${col}" fill-opacity="${n.own ? 0.18 : 0.07}" stroke-opacity="${n.own ? 1 : 0.6}" stroke-width="${n.own ? 1.6 : 1}" vector-effect="non-scaling-stroke"><title>${esc(n.ssid || '(oculta)')} · canal ${n.channel} · ${n.width} MHz · ${n.rssi} dBm</title></path>`;
      if (!n.hidden && n.rssi > -84) labels.push({ x: (x0 + x1) / 2, y: top - 5, t: n.ssid, own: n.own });
    }
    if (b.best) {
      const bx = x(chToMhz(b.best.channel));
      out += `<line x1="${bx}" x2="${bx}" y1="${padT}" y2="${base}" style="stroke:var(--ok)" stroke-width="1.5" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>`;
    }
    labels.sort((a, z) => Number(z.own) - Number(a.own) || a.y - z.y);
    const placed = [];
    for (const l of labels) {
      let yy = Math.max(padT + 10, l.y); let tries = 0;
      while (placed.some((p) => Math.abs(p.x - l.x) < 96 && Math.abs(p.y - yy) < 12) && tries++ < 12) yy += 12;
      if (yy > base - 4 || tries > 12) continue; placed.push({ x: l.x, y: yy });
      out += `<text x="${l.x}" y="${yy}" text-anchor="middle" font-size="11" font-weight="${l.own ? 600 : 400}" style="fill:${l.own ? 'var(--accent)' : 'var(--text-2)'};${T}">${esc(l.t.length > 16 ? l.t.slice(0, 15) + '…' : l.t)}</text>`;
    }
    svg.innerHTML = out;
  }

  function sparkline(svg, series) {
    const H = 48; const W = fit(svg, 300, H); const all = series.flat().filter((v) => v != null);
    if (!all.length) { svg.innerHTML = ''; return; }
    const m = Math.max(10, ...all) * 1.15; const cols = ['var(--accent)', 'var(--neighbor)'];
    svg.innerHTML = series.map((vals, i) => {
      let d = ''; let started = false;
      vals.forEach((v, j) => { if (v == null) { started = false; return; } d += `${started ? 'L' : 'M'}${((j / Math.max(1, vals.length - 1)) * W).toFixed(1)},${(H - (v / m) * (H - 4) - 2).toFixed(1)}`; started = true; });
      return `<path d="${d}" fill="none" style="stroke:${cols[i]}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
    }).join('');
  }

  // Medidor de velocidad: anillo de 270° con escala logarítmica (0-1000 Mbps) y transición suave
  function speedGauge(svg, value, max = 1000) {
    const target = Math.max(0, Math.min(max, value || 0));
    const from = svg._v ?? 0;
    cancelAnimationFrame(svg._raf);
    const draw = (v) => { svg._v = v; drawSpeedGauge(svg, v, max); };
    if (Math.abs(target - from) < 0.05 || matchMedia('(prefers-reduced-motion: reduce)').matches) { draw(target); return; }
    const t0 = performance.now(); const dur = 520;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur); const e = 1 - Math.pow(1 - k, 3); // ease-out
      draw(from + (target - from) * e);
      if (k < 1) svg._raf = requestAnimationFrame(step);
    };
    svg._raf = requestAnimationFrame(step);
  }
  function drawSpeedGauge(svg, v, max) {
    const cx = 150; const cy = 136; const r = 104; const sw = 12;
    const a0 = Math.PI * 0.75; const span = Math.PI * 1.5; // de abajo-izquierda a abajo-derecha
    const frac = (x) => Math.log10(1 + Math.min(x, max)) / Math.log10(1 + max);
    const pt = (a, rr = r) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)];
    const arc = (f0, f1) => {
      const s0 = a0 + span * f0; const s1 = a0 + span * f1;
      const [x0, y0] = pt(s0); const [x1, y1] = pt(s1);
      return `M${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${s1 - s0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
    };
    const f = frac(v);
    let labels = '';
    for (const t of [0, 10, 50, 100, 250, 500, 1000]) {
      const [tx, ty] = pt(a0 + span * frac(t), r - 26);
      labels += `<text x="${tx.toFixed(1)}" y="${(ty + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" style="fill:var(--muted);opacity:${v > 0 && frac(t) <= f ? 0.95 : 0.6};${T}">${t}</text>`;
    }
    const [ex, ey] = pt(a0 + span * f);
    const num = v >= 100 ? Math.round(v) : v.toFixed(1);
    svg.innerHTML = `<path d="${arc(0, 1)}" fill="none" stroke-linecap="round" stroke-width="${sw}" style="stroke:var(--surface-2)"/>
      ${f > 0.002 ? `<path d="${arc(0, f)}" fill="none" stroke-linecap="round" stroke-width="${sw}" style="stroke:var(--accent)"/>
      <circle cx="${ex.toFixed(2)}" cy="${ey.toFixed(2)}" r="3.2" style="fill:var(--surface)"/>` : ''}
      ${labels}
      <text x="${cx}" y="${cy + 10}" text-anchor="middle" font-size="50" font-weight="600" letter-spacing="-1" style="fill:var(--text);${T}">${num}</text>
      <text x="${cx}" y="${cy + 34}" text-anchor="middle" font-size="12.5" style="fill:var(--muted);${T}">Mbps de descarga</text>`;
  }

  function speedHistory(svg, list) {
    const W = fit(svg, 900); const H = 160; const pad = 36;
    const items = [...list].reverse().slice(-24);
    if (!items.length) { svg.innerHTML = `<text x="${W / 2}" y="84" text-anchor="middle" font-size="12" style="fill:var(--muted);${T}">Sin pruebas guardadas</text>`; return; }
    const m = Math.max(10, ...items.map((i) => Math.max(i.download, i.upload))) * 1.1;
    const bw = Math.min(64, (W - pad * 2) / items.length); const base = H - 20;
    let out = `<line x1="${pad}" x2="${W - 8}" y1="${base}" y2="${base}" style="stroke:var(--border-strong)"/><text x="${pad - 6}" y="14" text-anchor="end" font-size="10" style="fill:var(--muted);${T}">${Math.round(m)}</text><text x="${pad - 6}" y="${base}" text-anchor="end" font-size="10" style="fill:var(--muted);${T}">0</text>`;
    items.forEach((it, i) => {
      const x0 = pad + 6 + i * bw; const w = Math.max(4, bw * 0.34);
      const hd = (it.download / m) * (base - 10); const hu = (it.upload / m) * (base - 10);
      out += `<rect x="${x0}" y="${base - hd}" width="${w}" height="${hd}" style="fill:var(--accent)"><title>Descarga ${it.download} Mbps</title></rect><rect x="${x0 + w + 2}" y="${base - hu}" width="${w}" height="${hu}" style="fill:var(--neighbor)"><title>Subida ${it.upload} Mbps</title></rect>`;
      const d = new Date(it.at);
      if (bw > 44) out += `<text x="${x0 + w}" y="${H - 5}" text-anchor="middle" font-size="10" style="fill:var(--muted);${T}">${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</text>`;
    });
    svg.innerHTML = out;
  }

  /** Descarga promedio por hora del día (0-23): muestra si el servicio baja en horas pico. */
  function speedByHour(svg, list) {
    const W = fit(svg, 900); const H = 150; const pad = 36; const base = H - 20;
    const sum = Array(24).fill(0); const cnt = Array(24).fill(0);
    for (const it of list) { if (!(it.download > 0)) continue; const h = new Date(it.at).getHours(); sum[h] += it.download; cnt[h]++; }
    const avg = sum.map((s, i) => (cnt[i] ? s / cnt[i] : null));
    const vals = avg.filter((v) => v != null);
    if (vals.length < 2) { svg.innerHTML = `<text x="${W / 2}" y="78" text-anchor="middle" font-size="12" style="fill:var(--muted);${T}">Se necesitan mediciones en al menos dos horas distintas</text>`; return; }
    const m = Math.max(...vals) * 1.1; const bw = (W - pad - 8) / 24; const best = Math.max(...vals);
    let out = `<line x1="${pad}" x2="${W - 8}" y1="${base}" y2="${base}" style="stroke:var(--border-strong)"/><text x="${pad - 6}" y="14" text-anchor="end" font-size="10" style="fill:var(--muted);${T}">${Math.round(m)}</text>`;
    avg.forEach((v, h) => {
      const x0 = pad + h * bw;
      if (v != null) { const hh = (v / m) * (base - 10); out += `<rect x="${x0 + bw * 0.18}" y="${base - hh}" width="${bw * 0.64}" height="${hh}" style="fill:${v < best * 0.6 ? 'var(--warn)' : 'var(--accent)'}"><title>${h}:00 · ${v.toFixed(0)} Mbps promedio (${cnt[h]} pruebas)</title></rect>`; }
      if (h % 3 === 0) out += `<text x="${x0 + bw / 2}" y="${H - 5}" text-anchor="middle" font-size="10" style="fill:var(--muted);${T}">${String(h).padStart(2, '0')}h</text>`;
    });
    svg.innerHTML = out;
  }

  function historyChart(svg, hist) {
    const W = fit(svg, 900); const H = 180; const padL = 36; const pts = hist.slice(-24 * 60);
    if (pts.length < 2) { svg.innerHTML = `<text x="${W / 2}" y="94" text-anchor="middle" font-size="12" style="fill:var(--muted);${T}">Aún no hay suficientes muestras</text>`; return; }
    const t0 = pts[0].t; const t1 = pts[pts.length - 1].t; const tx = (t) => padL + ((t - t0) / Math.max(1, t1 - t0)) * (W - padL - 8);
    const m = Math.max(30, ...pts.map((p) => Math.max(p.gw || 0, p.inet || 0))) * 1.1; const base = H - 20;
    const ty = (v) => base - (v / m) * (base - 10);
    const line = (key, col) => { let d = ''; let s = false; for (const p of pts) { if (p[key] == null) { s = false; continue; } d += `${s ? 'L' : 'M'}${tx(p.t).toFixed(1)},${ty(p[key]).toFixed(1)}`; s = true; } return `<path d="${d}" fill="none" style="stroke:${col}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`; };
    const fmt = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    let out = '';
    for (const f of [0, 0.5, 1]) out += `<line x1="${padL}" x2="${W - 8}" y1="${ty(m * f)}" y2="${ty(m * f)}" style="stroke:${f ? 'var(--border)' : 'var(--border-strong)'}"/><text x="${padL - 6}" y="${ty(m * f) + 3}" text-anchor="end" font-size="10" style="fill:var(--muted);${T}">${Math.round(m * f)}</text>`;
    for (const p of pts) if ((p.inetLoss || 0) >= 50 || (p.gwLoss || 0) >= 50) out += `<rect x="${tx(p.t) - 1.5}" y="10" width="3" height="${base - 10}" style="fill:var(--bad)" opacity=".5"/>`;
    out += line('inet', 'var(--neighbor)') + line('gw', 'var(--accent)');
    out += `<text x="${padL}" y="${H - 5}" font-size="10" style="fill:var(--muted);${T}">${fmt(t0)}</text><text x="${W - 8}" y="${H - 5}" text-anchor="end" font-size="10" style="fill:var(--muted);${T}">${fmt(t1)}</text>`;
    svg.innerHTML = out;
  }

  window.Charts = { gauge, spectrum, sparkline, speedGauge, speedHistory, speedByHour, historyChart, toneColor, esc };
})();
