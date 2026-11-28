# Bitacora NOC — Sistema de Registro Operativo

Sistema web para el registro operativo del NOC (Network Operations Center). Permite a los operadores de cada turno registrar la actividad diaria: pollings de servidores, backups, procesos batch, novedades de turno y pase de turno.

**URL:** https://operanoc.github.io/nocronograma/

## Arquitectura

- Aplicación de un solo archivo HTML (`index.html`), sin build tools, publicada en GitHub Pages.
- Datos y usuarios en **Supabase** (proyecto `bitacora-noc`). El repo ya no guarda datos ni contraseñas.
- La página usa solo la clave pública (publishable) de Supabase. Por sí sola no permite leer ni escribir nada:
  las tablas tienen RLS sin políticas y todo pasa por funciones del servidor que exigen una sesión válida.
- Login validado en el servidor. Contraseñas con bcrypt. Sesiones de 24 h (se renuevan con el uso).
- Bloqueo de 15 minutos tras 8 intentos fallidos.
- Política de contraseñas: mínimo 10 caracteres, con letras y números.

### Funciones del servidor (RPC)

| Función | Uso |
|---|---|
| `login`, `logout` | Inicio y cierre de sesión |
| `change_password` | Cambio de clave propio |
| `admin_set_password` | Blanqueo de clave (solo admin) |
| `file_get`, `file_list`, `file_put` | Lectura y escritura de días, chat y novedades |

Roles: `admin`, `operator`, `readonly` (solo lectura, no puede escribir). Novedades: solo admin.

## Funcionalidades

- **Pollings** — Registro de inicio/fin por servidor, agrupados por país.
- **Backups** — Control con fecha, hora, duración automática, JOB y estado.
- **Procesos** — Checklist de procesos fijos y personalizados con estado OK/Error.
- **Novedades** — Timeline cronológico con operador y hora.
- **Pase de turno** — Obligatorio, bloquea el día para operadores.
- **Dashboard** — Métricas y reportes por período (solo admin).
- **Calendario**, **Búsqueda**, **Exportar CSV**, **Importar XLSX** (solo admin).

## Administración de usuarios

Los usuarios se gestionan en Supabase (tabla `app_users`), desde el SQL Editor del proyecto.
Las claves se blanquean desde la app (menú admin) o con `admin_set_password`.
