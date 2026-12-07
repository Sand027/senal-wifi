<p align="center">
  <img src="assets/icon.png" alt="Logo de Señal" width="96">
</p>

<h1 align="center">Señal</h1>

<p align="center">
  <b>Diagnóstico y optimización de tu WiFi en casa, para cualquier módem.</b><br>
  App de escritorio para Windows, gratuita y de código abierto.
</p>

<p align="center">
  <a href="https://github.com/Sand027/senal-wifi/releases/latest"><img src="https://img.shields.io/github/v/release/Sand027/senal-wifi?label=descargar&color=2f81f7" alt="Descargar"></a>
  <a href="https://github.com/Sand027/senal-wifi/actions/workflows/pruebas.yml"><img src="https://github.com/Sand027/senal-wifi/actions/workflows/pruebas.yml/badge.svg" alt="Pruebas"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencia-MIT-green.svg" alt="Licencia MIT"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?logo=windows&logoColor=white" alt="Windows 10 y 11">
  <img src="https://img.shields.io/badge/Electron-33-47848F?logo=electron&logoColor=white" alt="Electron 33">
</p>

<p align="center">
  <img src="docs/capturas/resumen.png" alt="Pantalla de resumen de Señal" width="820">
</p>

Señal revisa tu red doméstica, encuentra el mejor canal, muestra los dispositivos conectados, mide la velocidad, te ayuda a cambiar canal y contraseña en tu módem y te avisa cuando algo falla. Funciona con módems y routers de cualquier marca (Huawei, ZTE, TP-Link, Technicolor, Arris…).

## ✨ Funciones

- 📶 **Calificación de 0 a 100** de tu red, con recomendaciones claras y en español.
- 📊 **Mapa de canales** de 2.4 y 5 GHz con las redes vecinas y el canal recomendado.
- 📱 **Dispositivos conectados** con fabricante, tipo e IP; detecta equipos nuevos.
- ⚡ **Prueba de velocidad** con historial y comparación contra tu plan.
- 🛠️ **Asistente para tu módem**: abre su panel, encuentra los campos y rellena los valores recomendados.
- 🔔 **Alertas en segundo plano** desde la bandeja de Windows: caídas, señal débil, dispositivos nuevos, doble NAT.
- 🌙 Tema claro y oscuro. Sin cuentas, sin anuncios, sin telemetría.

## 📥 Descargar

Descarga **`Senal-Instalador.exe`** desde la [última versión](https://github.com/Sand027/senal-wifi/releases/latest) y ábrelo. No pide permisos de administrador.

> **Aviso de Windows SmartScreen:** como el instalador todavía no tiene firma digital de pago, Windows puede mostrar *"Windows protegió tu PC"*. Da clic en **Más información → Ejecutar de todas formas**. El código completo está en este repositorio y el instalador lo construye GitHub Actions a partir de él.

## 🖼️ Capturas

| Canales | Dispositivos |
|---|---|
| <img src="docs/capturas/canales.png" alt="Canales"> | <img src="docs/capturas/dispositivos.png" alt="Dispositivos"> |
| **Diagnóstico** | **Tema claro** |
| <img src="docs/capturas/diagnostico.png" alt="Diagnóstico"> | <img src="docs/capturas/resumen-claro.png" alt="Tema claro"> |

<sub>Los nombres de red y direcciones MAC de las capturas están ocultos.</sub>

## 🧑‍💻 Ejecutar desde el código

Requisitos: Windows 10/11 y Node.js 20 o superior.

```bash
git clone https://github.com/Sand027/senal-wifi.git
cd senal-wifi
npm install
npm start
```

> Si `npm install` no descarga Electron (pasa con Node 26 por la política de scripts de npm), ejecuta `node node_modules/electron/install.js`.

Para generar tú mismo el instalador `dist/Senal-Instalador.exe` y la versión lista para ejecutar `dist/win-unpacked/`: `npm run dist`. El instalador no pide permisos de administrador.

Pruebas del motor (no necesitan red): `npm run test:backend` (incluye `test/alerts-score.js`: puntaje, descartes, doble NAT y canales).
Prueba del asistente sobre una página de módem simulada: `npx electron test/assist-test.js`.

## Qué hace cada pantalla

| Pantalla | Qué muestra |
|---|---|
| **Resumen** | Calificación 0-100, señal, latencia, tráfico, dispositivos y ruta a internet (detecta doble NAT). |
| **Diagnóstico** | Revisión completa en menos de un minuto: incluye una prueba de velocidad corta (si no hay una de las últimas 2 h) y la comprobación de DMZ cuando hay doble NAT. Si una métrica no se puede medir se muestra el motivo y el puntaje se calcula con las demás. Cada recomendación se puede descartar. |
| **Canales** | Espectro de 2.4 y 5 GHz con todas las redes vecinas, calificación de cada canal y canal recomendado. |
| **Dispositivos** | Tabla de equipos con tipo, IP, MAC, fabricante y estado; se pueden renombrar. |
| **Velocidad** | Descarga, subida, ping, variación, comparación con tu plan e historial. |
| **Módem** | Marca/modelo detectados, valores recomendados y cómo aplicarlos; cambio de contraseña. |
| **Alertas** | Gráfica de 24 h y avisos: señal débil, caídas, WiFi inestable, dispositivos nuevos, canal de 2.4 GHz en Auto o fuera de 1/6/11 y 160 MHz en malla inalámbrica. Cada alerta se puede descartar; vuelve sola si la condición cambia o empeora, y la sección *Alertas descartadas* permite restaurarlas. |

Al cerrar la ventana el monitoreo continúa desde la bandeja del sistema y envía notificaciones de Windows. La interfaz tiene tema claro y oscuro (Ajustes › Tema).

## Cómo se comunica con el módem

Cada módem de proveedor (Huawei, ZTE, Technicolor, Arris…) tiene un panel distinto y muchos no tienen API pública. Por eso la app usa tres niveles:

1. **Sin contraseña (todos):** escaneo WiFi con la API nativa de Windows, ARP/NetBIOS/mDNS para dispositivos, UPnP-IGD para modelo, tiempo encendido y tráfico.
   Los nombres y modelos de los dispositivos salen de lo que cada equipo anuncia (mDNS/Bonjour y UPnP).
2. **Conexión directa (API estándar):** OpenWrt (ubus) y TR-064 (FRITZ!Box y otros). Cambian canal y contraseña al instante. Para Huawei HG8145V5 (Telmex) hay un conector experimental: inicia sesión, lista dispositivos y guarda un diagnóstico de la estructura de sus páginas; el cambio de canal directo aún no está implementado.
3. **Asistente universal (cualquier marca):** abre el panel web de tu módem dentro de la app; tú inicias sesión, y Señal encuentra los campos de canal, ancho y contraseña por su contenido, los resalta y los rellena con los valores recomendados. Tú confirmas con **Guardar** en el módem.

Los TP-Link Deco solo se configuran desde su app; para ellos Señal te da la ruta exacta y los valores.

## Privacidad y límites

- Solo analiza tu propia red; nunca intenta adivinar contraseñas ni entrar a equipos ajenos.
- Las contraseñas que eliges recordar se cifran con DPAPI de Windows (`safeStorage`).
- La prueba de velocidad usa los servidores públicos de Cloudflare.
- La comprobación de doble NAT abre por UPnP un puerto temporal en tu router (se cierra al terminar y vence a los 2 minutos) y pide a `ifconfig.co` que intente conectarse a tu IP pública en ese puerto. La primera vez Windows puede pedir permiso de firewall para Señal; acéptalo y pulsa **Comprobar**.
- Windows 11 puede pedir permiso de **Ubicación** para escanear redes WiFi (la app te avisa si falta).
- El análisis de canales se hace desde la ubicación de tu PC; si el módem está lejos, el resultado puede variar.

## Estructura

```
main.js, preload.js        Proceso principal de Electron (IPC, bandeja, notificaciones)
src/backend/wlan.ps1       Escaneo WiFi nativo (wlanapi.dll) + lectura de IEs (ancho, carga, WiFi 6/7)
src/backend/channels.js    Modelo de interferencia y recomendación de canal
src/backend/devices.js     Descubrimiento de dispositivos
src/backend/network.js     Configuración IP, ping, trazado (doble NAT), DNS
src/backend/speed.js       Prueba de velocidad
src/backend/natcheck.js    Doble NAT: ¿está mitigado con DMZ/UPnP?
src/backend/channelwatch.js Historial de canales por banda (canal en Auto, 160 MHz en malla)
src/backend/dismiss.js     Alertas y recomendaciones descartadas
src/backend/advisor.js     Calificación de salud y recomendaciones
src/backend/monitor.js     Vigilancia en segundo plano y alertas
src/backend/router/        Detección de marca, UPnP, OpenWrt, TR-064, asistente web
src/ui/                    Interfaz (HTML/CSS/JS sin dependencias; colores por variables CSS en styles.css)
data/oui.tsv               Base de fabricantes por MAC (Wireshark manuf)
```

## 🗺️ Próximos pasos

- [ ] Cambio de canal directo en módems Huawei de Telmex
- [ ] Firma digital del instalador
- [ ] Versión en inglés de la interfaz

¿Tienes una idea? [Ábrela como issue](https://github.com/Sand027/senal-wifi/issues/new/choose).

## 🤝 Contribuir

Las contribuciones son bienvenidas, sobre todo **soporte para más módems**. Lee la [guía para contribuir](CONTRIBUTING.md). Las fallas de seguridad se reportan en privado ([SECURITY.md](SECURITY.md)).

Si Señal te sirvió, dale una ⭐ al repositorio.

## 🙏 Créditos

- Base de fabricantes por MAC (`data/oui.tsv`): archivo *manuf* del proyecto [Wireshark](https://www.wireshark.org/), generado a partir del registro público de la IEEE.
- Pruebas de velocidad con los servidores públicos de [Cloudflare](https://speed.cloudflare.com/).

## 📄 Licencia

[MIT](LICENSE) © Oscar Sandoval Cabrera
