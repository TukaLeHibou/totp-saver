<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <b>Español</b> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

TOTP Saver guarda una copia de tus códigos de doble factor en tu propia red. Importas la exportación de Google Authenticator o tus enlaces `otpauth://` y lees los mismos códigos de 6 dígitos en un navegador, desde tu PC o tu móvil.

Tu navegador cifra la bóveda con tu frase de contraseña antes de enviarla. El servidor guarda una línea cifrada y nada más.

- Unas 700 líneas de Rust y 1.400 de JavaScript, HTML y CSS. Puedes leerlo todo en una hora.
- Sin crates: la biblioteca estándar de Rust y el `libsqlite3` de Debian. `cargo tree` solo muestra el proyecto.
- El servidor no contiene código que abra una conexión. La página solo puede hablar con su propio servidor (CSP `connect-src 'self'`). En el contenedor, nftables bloquea y cuenta cualquier paquete que intente salir.
- AES-256-GCM, con una clave derivada de tu frase de contraseña mediante PBKDF2-SHA256 (600.000 iteraciones) en tu navegador. Un disco o una copia de seguridad robados dan una línea cifrada, sin siquiera los nombres de las cuentas.
- Basta con 1 vCPU y 512 MB de RAM. El servicio usa unos 4 MB.
- 9 idiomas: inglés, francés, español, portugués, italiano, alemán, ruso, chino y japonés. La página sigue el idioma de tu navegador.

> Mantén tu aplicación de autenticación en el móvil. TOTP Saver es una copia de seguridad y un segundo lugar donde leer tus códigos.

## Instalación en Proxmox VE

En el host de Proxmox, como root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Lee antes [ct/totp-saver.sh](../ct/totp-saver.sh): es corto y está comentado. El script:

1. pide un ID de contenedor, una IP fija, la IP de tu proxy inverso y, si quieres SSH, una IP de administración;
2. descarga el archivo de la release en el host y comprueba su SHA-256;
3. crea un contenedor Debian 13 sin privilegios (1 vCPU, 512 MB, 2 GB) con `libsqlite3-0`, `nftables` y `unattended-upgrades`;
4. instala el binario, el servicio systemd y el cortafuegos, y muestra un código de configuración.

Apunta tu proxy inverso (HAProxy, Nginx, Caddy, Traefik...) a `http://<IP del contenedor>:8080` y sírvelo por HTTPS. Los navegadores desactivan WebCrypto en HTTP simple, incluso en una red local. Abre la dirección HTTPS, escribe el código de configuración, elige una frase de 5 o 6 palabras al azar e importa tus cuentas.

Para actualizar: `bash totp-saver.sh update <CTID>`. El host descarga y comprueba la nueva release. El contenedor sigue sin enviar nada fuera.

Para una instalación desatendida, pasa las respuestas como variables de entorno. La cabecera del script las enumera.

## Importar desde Google Authenticator

En Google Authenticator, abre el menú y luego Transferir cuentas > Exportar cuentas. La aplicación muestra un código QR por cada 10 cuentas.

- Escanea el código QR con un lector que muestre su texto (`otpauth-migration://offline?data=...`) y pega ese texto en Importar, un enlace por línea.
- Chrome en Android y macOS, y Edge, también leen un código QR desde una imagen: Importar > imagen. La página lo decodifica en local y no sube nada.

Ese código QR contiene todos tus secretos en claro. Borra después las capturas o fotos, vacía la papelera y pausa la copia automática de fotos mientras lo haces.

## Cómo funciona

```
Browser (your passphrase stays here)                 Container
  PBKDF2-SHA256, 600k iterations                    totp-saver (Rust, user totp-saver)
   ├─ 256 bits: AES-256-GCM key ── encrypts ──┐       │
   └─ 256 bits: token (proof of passphrase)   │       │  SQLite: encrypted vault + token
                                              ▼       │
  GET  /api/status   salt + iterations  ◄──────────── public
  GET  /api/vault    encrypted vault    ◄──────────── token required, 5 failures / 5 min
  PUT  /api/vault    encrypted vault    ────────────► token required (setup code the first time)
```

- La clave y el token salen de dos mitades distintas de la salida de PBKDF2. Conocer el token no revela nada de la clave.
- El servidor solo envía la bóveda cifrada al cliente que presenta el token. Sin tu frase, un atacante tiene que adivinar en línea, a 5 intentos cada 5 minutos.
- Solo quien tiene el código de configuración de un solo uso puede crear la primera bóveda. Nadie más en tu red puede apropiarse de una instancia nueva.
- El servidor guarda las últimas 50 versiones de la bóveda. Cambiar la frase las borra, así que una frase antigua filtrada ya no abre nada. SQLite `secure_delete` sobrescribe las páginas borradas.
- La página se bloquea tras 2 minutos sin actividad.

## Compruébalo tú mismo

En el contenedor:

```bash
nft list chain inet totp_saver output     # el contador "refused output" debe seguir en 0
ss -tnp                                   # solo conexiones desde tu proxy inverso
strings /var/lib/totp-saver/vault.db | grep '^v1'   # solo líneas cifradas
```

El cortafuegos deja salir al usuario `_apt`, para las actualizaciones de Debian, y bloquea el resto, root y `totp-saver` incluidos. Los comandos de red que lances tú en el contenedor aparecerán en ese contador.

Para recompilar la release y comparar, en Debian 13 con `rustc cargo libsqlite3-dev`:

```bash
bash scripts/build-release.sh v1.0.0      # muestra el SHA-256 del archivo y del binario
```

La compilación es reproducible. Deberías obtener los hashes de `SHA256SUMS` de la release de GitHub.

Para ejecutar las pruebas, en Debian 13 con además `nodejs curl sqlite3 strace`:

```bash
cargo test --offline                      # pruebas unitarias de Rust
node tests/core.test.js                   # vectores RFC 4226/6238, exportación de Google, cifrado, traducciones
bash tests/server.sh target/release/totp-saver   # 36 comprobaciones HTTP bajo strace, 0 connect()
```

## Límites

- Puedes auditar este proyecto. Debian, el compilador de Rust y tu navegador son otra historia.
- Tu navegador hace sus propias llamadas de red (sincronización, navegación segura). La página no puede.
- Un atacante que controle el contenedor en marcha podría modificar la página y capturar tu frase la próxima vez que la abras. El cortafuegos y la regla de "solo el proxy inverso" lo dificultan. El cifrado en reposo protege un disco o una copia robados, no un servidor activo en manos de otro.
- Si pierdes tu frase, pierdes la bóveda. Guarda otra copia: una exportación en claro, impresa y guardada bajo llave, sirve.
- community-scripts.org solo incluye proyectos con más de 6 meses y más de 1.000 estrellas en GitHub, así que TOTP Saver no forma parte. El instalador funciona igual: un comando en el host, un LXC sin privilegios.

## Archivos

```
src/main.rs           rutas HTTP, código de configuración, límite de intentos, límite de conexiones
src/http.rs           analizador HTTP/1.1 mínimo y cabeceras de seguridad
src/db.rs             SQLite a través de 12 funciones de libsqlite3
static/core.js        base32, lector de la exportación de Google, TOTP/HOTP, cifrado (sin DOM, sin red)
static/app.js         interfaz (solo textContent, nunca innerHTML)
static/i18n.js        traducciones
static/icon.svg       logo
packaging/            servicio systemd, plantilla nftables
ct/totp-saver.sh      instalador y actualizador para Proxmox VE
scripts/build-release.sh   compilación reproducible de la release
tests/                pruebas de Node y shell
docs/                 este README en 8 idiomas más
```

## Licencia

MIT
