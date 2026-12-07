'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (ch) => (...args) => ipcRenderer.invoke(ch, ...args).then((r) => { if (!r.ok) throw new Error(r.error); return r.data; });

contextBridge.exposeInMainWorld('senal', {
  overview: call('overview'),
  latency: call('net:latency'),
  scan: call('wifi:scan'),
  status: call('wifi:status'),
  trace: call('net:trace'),
  dns: call('net:dns'),
  devices: { scan: call('devices:scan'), rename: call('devices:rename'), forget: call('devices:forget') },
  speed: { run: call('speed:run'), history: call('speed:history') },
  router: {
    detect: call('router:detect'), diagnose: call('router:diagnose'), traffic: call('router:traffic'), connect: call('router:connect'), reconnect: call('router:reconnect'),
    wifi: call('router:wifi'), setChannel: call('router:setChannel'), setPassword: call('router:setPassword'), clients: call('router:clients'),
  },
  admin: { open: call('admin:open'), assist: call('admin:assist') },
  optimize: call('optimize'),
  lastReport: call('report:last'),
  settings: { get: call('settings:get'), set: call('settings:set') },
  alerts: { get: call('alerts:get'), read: call('alerts:read'), clear: call('alerts:clear'), dismiss: call('alerts:dismiss'), restore: call('alerts:restore'), dismissed: call('alerts:dismissed') },
  nat: { check: call('nat:check') },
  history: call('history:get'),
  openExternal: call('shell:open'),
  on: (fn) => ipcRenderer.on('event', (_e, ev) => fn(ev)),
});
