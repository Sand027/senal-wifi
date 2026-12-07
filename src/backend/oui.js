'use strict';
const fs = require('fs');
const path = require('path');

let table = null;
function load() {
  if (table) return table;
  table = new Map();
  try {
    const txt = fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'oui.tsv'), 'utf8');
    for (const line of txt.split('\n')) { const t = line.indexOf('\t'); if (t === 6) table.set(line.slice(0, 6), line.slice(7)); }
  } catch { /* sin base de fabricantes */ }
  return table;
}

/** MAC aleatoria (privada): bit "administrada localmente" activo. Típico de iPhone/Android/Windows. */
function isRandomized(mac) {
  const b = parseInt(mac.slice(0, 2), 16);
  return (b & 0x02) === 0x02;
}

function vendor(mac) {
  if (!mac) return null;
  if (isRandomized(mac)) return null;
  return load().get(mac.replace(/[:-]/g, '').slice(0, 6).toUpperCase()) || null;
}

// Tipo de dispositivo a partir del fabricante y el nombre
const RULES = [
  [/iphone|ipad|android|galaxy|pixel|redmi|moto|huawei-p|honor|oppo|vivo|realme|sm-[a-z]\d|^a\d{2}-|mobile|phone|ady-lx/i, 'phone'],
  [/ipad|tab|tablet/i, 'tablet'],
  [/tv|roku|chromecast|fire.?tv|bravia|webos|tizen|vizio|hisense|tcl|android.?tv|shield/i, 'tv'],
  [/echo|alexa|amazon|google.?home|nest|sonos|homepod/i, 'speaker'],
  [/espressif|esp[_-]|tuya|shelly|sonoff|broadlink|lifx|hue|philips.?light|wiz|yeelight|smart.?plug|xiaomi.?iot/i, 'iot'],
  [/printer|\bhp\b|epson|brother|canon|xerox|lexmark/i, 'printer'],
  [/playstation|ps[45]|xbox|nintendo|switch|steam/i, 'console'],
  [/macbook|imac|laptop|desktop|thinkpad|dell|lenovo|asus|acer|msi|surface|pc|intel|realtek|liteon|azurewave/i, 'computer'],
  [/tp-?link|deco|ubiquiti|netgear|linksys|mikrotik|zte|huawei|arris|technicolor|sagemcom|tenda|mercusys|repe|repeater|extender|mesh/i, 'network'],
  [/camera|cam|hikvision|dahua|ezviz|wyze|ring|arlo|imou/i, 'camera'],
  [/apple/i, 'apple'],
  [/samsung|xiaomi|motorola|oneplus|oppo|vivo/i, 'phone'],
];

function guessType({ name = '', vendor: v = '', randomized }) {
  const hay = `${name} ${v}`;
  for (const [re, type] of RULES) if (re.test(hay)) return type;
  if (randomized) return 'phone';
  return 'unknown';
}

module.exports = { vendor, isRandomized, guessType };
