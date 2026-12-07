# Cómo contribuir a Señal

¡Gracias por tu interés! Puedes ayudar reportando errores, agregando soporte para más módems o mejorando la interfaz.

## Preparar tu entorno (Windows 10/11)
```bash
git clone https://github.com/Sand027/senal-wifi.git
cd senal-wifi
npm install
npm start
```
Si `npm install` no descarga Electron, ejecuta `node node_modules/electron/install.js`.

## Flujo de trabajo
1. Haz un *fork* y crea una rama: `git checkout -b mejora/descripcion-corta`.
2. Corre las pruebas del motor (no necesitan red): `npm run test:backend`.
3. Si agregas un conector de módem, ponlo en `src/backend/router/` y regístralo en `vendors.js`.
4. Usa mensajes de commit claros (`feat: ...`, `fix: ...`, `docs: ...`).
5. Abre un *Pull Request* explicando qué cambia y cómo lo probaste.

## Agregar soporte para tu módem
La forma más útil de ayudar es abrir un issue **"Soporte para módem"** con la marca, el modelo y tu proveedor de internet. **No compartas** contraseñas, MAC ni el nombre de tu red.

## Privacidad
- No subas capturas con el nombre de tu red, direcciones MAC ni datos de tus dispositivos.
- La app nunca debe intentar entrar a equipos ajenos ni adivinar contraseñas.

Al participar aceptas el [Código de Conducta](CODE_OF_CONDUCT.md).
