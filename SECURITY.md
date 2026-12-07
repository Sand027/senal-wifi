# Política de seguridad

Señal se conecta al panel de tu módem y puede cambiar su configuración, así que la seguridad es prioridad.

## Reportar una vulnerabilidad
**No abras un issue público.** Usa **Security → Report a vulnerability** en este repositorio para avisarnos en privado, con los pasos para reproducirlo y su posible impacto.

## Cómo protege tus datos la app
- Solo analiza la red a la que está conectado tu equipo; nunca intenta adivinar contraseñas ni entrar a equipos ajenos.
- Las contraseñas que decides recordar se cifran con DPAPI de Windows (`safeStorage`) y no salen de tu computadora.
- No envía telemetría. Las únicas conexiones externas son la prueba de velocidad (Cloudflare) y la comprobación de doble NAT (`ifconfig.co`), que tú inicias.
