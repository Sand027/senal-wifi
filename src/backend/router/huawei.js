'use strict';
// Conector EXPERIMENTAL para módems de fibra Huawei (HG8145V5 y similares de Telmex/Totalplay).
// Huawei no publica una API: esto reproduce lo que hace su propia página web.
//  - Inicio de sesión: verificado contra el código de la página de acceso del HG8145V5 (config. TELMEX5GV5).
//  - Lista de dispositivos: según un script comunitario probado en el mismo modelo.
//  - Cambio de canal/contraseña: todavía NO implementado; primero hay que ver cómo lo envía la
//    página de configuración de este firmware (ver diagnose()). Para eso está el asistente web.
// El módem bloquea el acceso un minuto tras 3 intentos fallidos: nunca se reintenta solo.

function create({ host, user, password }) {
  const base = `http://${host}`;
  let cookie = 'Cookie=body:Language:english:id=-1';
  let logged = false;

  async function req(path, { method = 'GET', body } = {}) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
    try {
      const r = await fetch(base + path, { method, body, redirect: 'manual', signal: ctrl.signal, headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded', Referer: `${base}/` } });
      const set = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
      for (const c of set) { const kv = c.split(';')[0]; if (/^Cookie=/i.test(kv)) cookie = kv; }
      return { status: r.status, text: await r.text() };
    } finally { clearTimeout(t); }
  }
  const stripBom = (s) => s.replace(/^﻿/, '').replace(/^ï»¿/, '').trim();
  const unescapeHw = (s) => s.replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

  /** Separa los argumentos de una llamada tipo new Algo("a","b",...) */
  function args(str) {
    const out = []; const re = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^,\s][^,]*)/g; let m;
    while ((m = re.exec(str))) out.push(unescapeHw(m[1] ?? m[2] ?? m[3] ?? ''));
    return out;
  }

  return {
    id: 'huawei',
    experimental: true,
    capabilities: { channel: false, width: false, password: false, clients: true, diagnose: true },
    /** Solo pide el codigo de un solo uso (lo mismo que hace la pagina antes de enviar el formulario). */
    async probe() { const tok = stripBom((await req('/asp/GetRandCount.asp', { method: 'POST' })).text); return { ok: !!tok && tok.length <= 128, tokenLength: tok.length }; },
    async connect() {
      const tok = stripBom((await req('/asp/GetRandCount.asp', { method: 'POST' })).text);
      if (!tok || tok.length > 128) throw new Error('El módem no entregó el código de acceso (¿es un Huawei?)');
      const body = `UserName=${encodeURIComponent(user)}&PassWord=${encodeURIComponent(Buffer.from(password, 'utf8').toString('base64'))}&Language=english&x.X_HW_Token=${encodeURIComponent(tok)}`;
      const r = await req('/login.cgi', { method: 'POST', body });
      logged = /index\.asp/i.test(r.text);
      if (!logged) throw new Error('Usuario o contraseña incorrectos. Ojo: tras 3 intentos fallidos el módem se bloquea 1 minuto.');
      return true;
    },
    async getWifi() { return []; },
    async setChannel() { throw new Error('El cambio de canal directo en Huawei aún no está disponible. Usa el asistente sobre la página del módem.'); },
    async setPassword() { throw new Error('El cambio de contraseña directo en Huawei aún no está disponible. Usa el asistente sobre la página del módem.'); },
    async getClients() {
      const r = await req('/html/bbsp/common/GetLanUserDevInfo.asp', { method: 'POST' });
      const out = []; const re = /new\s+USERDevice\(([^)]*)\)/g; let m;
      while ((m = re.exec(r.text))) {
        const a = args(m[1]); if (a.length < 10) continue;
        // Posiciones según el script comunitario para HG8145V5: 1 IP, 2 MAC, 3 puerto/SSID, 6 estado, 9 nombre
        if (!/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(a[2])) continue;
        out.push({ ip: a[1], mac: a[2].toLowerCase().replace(/-/g, ':'), iface: a[3], online: /online/i.test(a[6]), name: a[9] && a[9] !== '--' ? a[9] : null });
      }
      return out.filter((c) => c.online !== false || c.name);
    },
    /**
     * Reúne la ESTRUCTURA de las páginas de WiFi (nombres de campos y direcciones de guardado),
     * sin valores: ni contraseñas, ni nombres de red, ni direcciones MAC. Sirve para terminar
     * el cambio de canal directo con datos reales de este firmware.
     */
    async diagnose() {
      const pages = ['/html/amp/wlanbasic/WlanBasic.asp', '/html/amp/wlanbasic/WlanBasic.asp?5G', '/html/amp/wlanadv/WlanAdvance.asp', '/html/amp/wlanadv/WlanAdvance.asp?5G', '/html/bbsp/common/GetLanUserDevInfo.asp', '/html/ssmp/deviceinfo/deviceinfo.asp'];
      const report = { model: 'Huawei', at: new Date().toISOString(), pages: [] };
      for (const p of pages) {
        try {
          const r = await req(p);
          const t = r.text;
          const uniq = (re, max = 40) => [...new Set([...t.matchAll(re)].map((m) => m[1]))].slice(0, max);
          report.pages.push({
            path: p, status: r.status, bytes: t.length, loginPage: /txt_Password/.test(t),
            hasToken: /hwonttoken|onttoken/i.test(t),
            saveUrls: uniq(/["']([^"']*\b(?:set|add|del|complex)\.cgi\?[^"']*)["']/g),
            parameters: uniq(/addParameter\(\s*["']([\w.]+)["']/g, 80),
            domains: uniq(/(InternetGatewayDevice(?:\.[A-Za-z_]+|\.\d+)+)/g, 30).map((d) => d.replace(/\.\d+/g, '.{i}')).filter((v, i, a) => a.indexOf(v) === i),
            selects: uniq(/<select[^>]*\bid=["']([\w.-]+)["']/gi),
            constructors: uniq(/function\s+(st\w+)\s*\(/g),
          });
        } catch (e) { report.pages.push({ path: p, error: String(e.message || e) }); }
      }
      return report;
    },
  };
}

module.exports = { create };
