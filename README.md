<img src="assets/icon.png" width="64" height="64" alt="">

# Señal

Aplicación de Windows para diagnosticar tu red doméstica. Mide la velocidad desde tu equipo, revisa los canales WiFi cercanos y consulta qué dispositivos detecta en la red local.

[Descargar para Windows](https://github.com/Sand027/senal-wifi/releases/latest) · [Capturas](#capturas) · [Ejecutar desde el código](#ejecutar-desde-el-código)

![Pantalla Velocidad de Señal con dos mediciones y el cambio en descarga, subida y latencia](docs/capturas/comparacion.png)

*Esta captura usa datos simulados. La comparación está disponible en el código de esta rama. Releases muestra la versión publicada.*

## Comprueba si un cambio ayudó

1. Abre **Velocidad** y guarda una primera medición.
2. Cambia de canal o haz el ajuste que quieras evaluar.
3. Mide otra vez desde el mismo lugar y sin otras descargas en curso.
4. En **Comparar mediciones**, elige **Antes** y **Después**. Revisa la descarga, la subida, el ping y su variación.

La comparación usa mediciones manuales de la misma red y tipo de conexión. Las pruebas previas a esta revisión siguen en el historial. Una medición representa lo que observó este equipo en ese momento.

## Qué puedes revisar

| Pantalla | Para qué sirve |
| --- | --- |
| Diagnóstico | Reúne las comprobaciones disponibles y explica qué observar primero. |
| Canales | Muestra redes cercanas en 2.4 y 5 GHz y propone canales según el escaneo local. |
| Dispositivos | Identifica los equipos que Windows o el módem pueden observar. La lista depende del equipo y de la red. |
| Velocidad | Guarda resultados y permite programar pruebas para observar cambios por horario. |
| Módem | Ofrece asistencia según el modelo. Las opciones disponibles dependen de su interfaz y configuración. |

## Capturas

| Canales | Dispositivos |
| --- | --- |
| ![Ocupación de canales WiFi](docs/capturas/canales.png) | ![Lista de dispositivos detectados](docs/capturas/dispositivos.png) |

Los nombres de red y direcciones MAC de las capturas se ocultaron o sustituyeron por datos de ejemplo.

## Ejecutar desde el código

Requisitos de desarrollo para esta rama: Windows 10 u 11 de 64 bits y Node.js 22 o posterior.

~~~powershell
git clone --branch revision/senal https://github.com/Sand027/senal-wifi.git
Set-Location senal-wifi
npm ci
npm start
~~~

Si tu configuración de npm omite el instalador de Electron, ejecuta `node node_modules/electron/install.js` antes de iniciar la app.

| Comando | Resultado |
| --- | --- |
| `npm run test:backend` | Pruebas del motor con datos de ejemplo y solicitudes simuladas. |
| `npm run dist -- --publish never` | Instalador local en `dist/Senal-Instalador.exe`. |

El instalador se genera sin certificado de firma. La compilación de GitHub Actions se puede consultar desde la etiqueta de cada versión.

## Datos y conexiones

- El historial, los ajustes y los nombres guardados se conservan en la carpeta de datos local de Señal.
- La medición de velocidad usa [Cloudflare](https://speed.cloudflare.com/). El diagnóstico puede consultar resolutores públicos y la comprobación específica de doble NAT usa un servicio externo para validar la ruta.
- Windows puede exigir permiso de ubicación para consultar redes WiFi. Las recomendaciones reflejan la señal observada desde donde está el equipo.

El motor usa PowerShell para las consultas de Windows. La interfaz usa Electron, HTML, CSS y JavaScript. La base de fabricantes por MAC procede de [Wireshark](https://www.wireshark.org/).

[Contribuir](CONTRIBUTING.md) · [Reportar un problema de seguridad](SECURITY.md) · [Licencia MIT](LICENSE)
