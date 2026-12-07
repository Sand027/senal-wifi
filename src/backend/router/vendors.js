'use strict';
// Huellas para reconocer la marca del módem/router y guías para cada una.
// Las rutas de menú son orientativas: cambian según modelo y versión de firmware.
// Por eso el asistente de la app además RESALTA automáticamente los campos en la página del módem.

const VENDORS = [
  {
    id: 'huawei', name: 'Huawei (ONT / módem de fibra)', isps: 'Telmex, Totalplay, Megacable',
    match: { body: /RndSecurityFormat|Cuscss\/login\.css|GetRandCount|HG8[0-9]{3}|EG8[0-9]{3}|huawei/i, oui: /huawei/i },
    connector: 'assist', direct: 'huawei',
    channelPath: 'Avanzado (Advanced) › WLAN › Configuración avanzada 2.4G / 5G › Canal',
    widthPath: 'Misma pantalla › Ancho de banda del canal (Channel Width)',
    passwordPath: 'WLAN › Configuración básica 2.4G / 5G › Clave precompartida WPA (WPA PreSharedKey)',
    devicesPath: 'Estado (Status) › Información de usuario › Dispositivos',
    loginHint: 'Usuario y contraseña de administrador vienen en la etiqueta del módem.',
  },
  {
    id: 'zte', name: 'ZTE (módem de fibra)', isps: 'Telmex, Izzi, Megacable',
    match: { body: /ZTE|ZXHN|F6[0-9]{2}[A-Z]?|Frm_Logintoken|_sessionTOKEN/i, oui: /zte/i },
    connector: 'assist',
    channelPath: 'Red local (Local Network) › WLAN › Configuración avanzada (WLAN Advanced) › Canal',
    widthPath: 'Misma pantalla › Ancho de banda (Bandwidth)',
    passwordPath: 'WLAN › Seguridad (Security) › Contraseña WPA',
    devicesPath: 'Estado › Red local › Dispositivos WLAN',
    loginHint: 'Usuario y contraseña de administrador vienen en la etiqueta del módem.',
  },
  {
    id: 'deco', name: 'TP-Link Deco (mesh)', isps: '',
    match: { upnp: /^(X\d{2}|deco|M[459]|S[47]|P9|BE\d{2})/i, upnpMaker: /TP-?LINK/i },
    connector: 'app',
    channelPath: 'App Deco › Más › Avanzado › Configuración de canal',
    widthPath: 'App Deco › Más › Avanzado › Configuración de canal › Ancho de banda',
    passwordPath: 'App Deco › Más › Ajustes Wi-Fi › Red principal',
    devicesPath: 'App Deco › Red › Clientes',
    loginHint: 'Los Deco solo se configuran completos desde la app Deco. Su página web muestra estado básico.',
  },
  {
    id: 'tplink', name: 'TP-Link (router)', isps: '',
    match: { body: /tplinkwifi|tp-?link|tpEncrypt|\/webpages\/login/i, oui: /tp-?link/i, server: /TP-LINK/i },
    connector: 'assist',
    channelPath: 'Avanzado › Inalámbrico › Configuración inalámbrica › Avanzado › Canal',
    widthPath: 'Misma pantalla › Ancho de canal',
    passwordPath: 'Básico › Inalámbrico › Contraseña',
    devicesPath: 'Mapa de red › Clientes',
    loginHint: 'Usa la contraseña que creaste al configurar el router.',
  },
  {
    id: 'openwrt', name: 'OpenWrt (LuCI)', isps: '',
    match: { body: /luci|openwrt/i, server: /uhttpd/i },
    connector: 'openwrt',
    channelPath: 'Red › Inalámbrico › Editar radio › Canal',
    passwordPath: 'Red › Inalámbrico › Editar red › Seguridad › Clave',
    devicesPath: 'Estado › Vista general › Clientes asociados',
    loginHint: 'Usuario root y tu contraseña de LuCI.',
  },
  {
    id: 'fritz', name: 'AVM FRITZ!Box', isps: '',
    match: { body: /fritz!?box|avm/i, upnpMaker: /AVM/i },
    connector: 'tr064',
    channelPath: 'WLAN › Canal inalámbrico',
    passwordPath: 'WLAN › Seguridad',
    devicesPath: 'Red doméstica › Red',
    loginHint: 'Contraseña de la FRITZ!Box (etiqueta inferior).',
  },
  {
    id: 'asus', name: 'ASUS', isps: '',
    match: { body: /asus|asuswrt|Main_Login\.asp/i, oui: /asus/i },
    connector: 'assist',
    channelPath: 'Inalámbrico › General › Canal de control',
    widthPath: 'Inalámbrico › General › Ancho de banda del canal',
    passwordPath: 'Inalámbrico › General › Clave WPA precompartida',
    devicesPath: 'Mapa de red › Clientes',
    loginHint: 'Usuario y contraseña que definiste al instalarlo.',
  },
  {
    id: 'technicolor', name: 'Technicolor / Vantiva', isps: 'Izzi, Megacable',
    match: { body: /technicolor|vantiva|thomson/i, oui: /technicolor|vantiva/i },
    connector: 'assist',
    channelPath: 'Gateway › Conexión › Wi-Fi › Editar › Canal',
    passwordPath: 'Gateway › Conexión › Wi-Fi › Editar › Contraseña',
    devicesPath: 'Dispositivos conectados',
    loginHint: 'Usuario y contraseña en la etiqueta del módem.',
  },
  {
    id: 'arris', name: 'ARRIS / CommScope', isps: 'Izzi',
    match: { body: /arris|commscope|surfboard/i, oui: /arris|commscope/i },
    connector: 'assist',
    channelPath: 'Gateway › WLAN › Radio › Canal',
    passwordPath: 'Gateway › WLAN › Seguridad › Contraseña',
    devicesPath: 'Gateway › Dispositivos conectados',
    loginHint: 'Usuario y contraseña en la etiqueta del módem.',
  },
  {
    id: 'sagemcom', name: 'Sagemcom', isps: 'Megacable',
    match: { body: /sagemcom|FAST\d{4}/i, oui: /sagemcom/i },
    connector: 'assist',
    channelPath: 'Wi-Fi › Configuración avanzada › Canal',
    passwordPath: 'Wi-Fi › Seguridad › Contraseña',
    devicesPath: 'Red local › Dispositivos',
    loginHint: 'Usuario y contraseña en la etiqueta del módem.',
  },
  {
    id: 'netgear', name: 'NETGEAR', isps: '',
    match: { body: /netgear|routerlogin/i, oui: /netgear/i },
    connector: 'assist',
    channelPath: 'Inalámbrico › Canal',
    passwordPath: 'Inalámbrico › Opciones de seguridad › Frase de contraseña',
    devicesPath: 'Dispositivos conectados',
    loginHint: 'Usuario admin y la contraseña que definiste.',
  },
  {
    id: 'mikrotik', name: 'MikroTik', isps: '',
    match: { body: /mikrotik|routeros|webfig/i, oui: /routerboard|mikrotik/i },
    connector: 'assist',
    channelPath: 'Wireless › Interfaces › wlan › Frequency',
    passwordPath: 'Wireless › Security Profiles › WPA2 Pre-Shared Key',
    devicesPath: 'Wireless › Registration',
    loginHint: 'Usuario admin.',
  },
];

const GENERIC = {
  id: 'generic', name: 'Módem / router', isps: '', connector: 'assist',
  channelPath: 'Busca una sección llamada "WLAN", "Wi-Fi" o "Inalámbrico" › Avanzado › Canal',
  widthPath: 'Misma pantalla › Ancho de banda / Bandwidth',
  passwordPath: '"WLAN" / "Wi-Fi" › Seguridad › Contraseña (WPA/PSK)',
  devicesPath: '"Estado", "Dispositivos" o "DHCP"',
  loginHint: 'Usuario y contraseña de administrador suelen venir en la etiqueta del equipo.',
};

function identify({ body = '', server = '', upnp = null, ouiVendor = '' }) {
  for (const v of VENDORS) {
    const m = v.match;
    if (m.upnpMaker && upnp && upnp.manufacturer && m.upnpMaker.test(upnp.manufacturer)) {
      if (!m.upnp || m.upnp.test(`${upnp.modelName} ${upnp.friendlyName}`)) return v;
    }
  }
  for (const v of VENDORS) {
    const m = v.match;
    if (m.body && m.body.test(body)) return v;
    if (m.server && server && m.server.test(server) && v.id !== 'deco') return v;
  }
  for (const v of VENDORS) if (v.match.oui && ouiVendor && v.match.oui.test(ouiVendor)) return v;
  return GENERIC;
}

module.exports = { VENDORS, GENERIC, identify };
