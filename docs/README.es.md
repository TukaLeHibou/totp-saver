<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">Tus códigos 2FA, respaldados en tu propia red.<br>Cifrados en tu navegador. Nunca en línea.</p>

<p align="center">
<a href="https://github.com/TukaLeHibou/totp-saver/releases/latest"><img src="https://img.shields.io/github/v/release/TukaLeHibou/totp-saver?color=black" alt="release"></a>
<a href="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml"><img src="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT"></a>
</p>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <b>Español</b> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

| | |
|---|---|
| 🔒 **Cifrado en el navegador** | AES-256-GCM, clave derivada con PBKDF2-SHA256 (600k). El servidor guarda una línea cifrada. |
| 🚫 **Nunca en línea** | Sin código de salida, CSP `connect-src 'self'` y un cortafuegos que bloquea y cuenta cualquier salida. |
| 🔍 **Auditable** | ~700 líneas de Rust, ~1.400 de JS/HTML/CSS, cero crates, compilación reproducible. |
| 🪶 **Ligero** | 1 vCPU, 512 MB de RAM. El servicio usa ~4 MB. |
| 🌍 **9 idiomas** | EN, FR, ES, PT, IT, DE, RU, ZH, JA. |

> Conserva tu app de autenticación. TOTP Saver es una copia de seguridad.

## Instalación en Proxmox VE

En el host, como root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

El script crea un LXC Debian 13 sin privilegios, comprueba el SHA-256 de la release y muestra un código de configuración. Después:

1. apunta tu proxy inverso a `http://<IP del contenedor>:8080` por **HTTPS** (los navegadores bloquean WebCrypto en HTTP simple);
2. abre la página, escribe el código de configuración y elige una frase de contraseña;
3. importa tus cuentas.

Actualizar: `bash totp-saver.sh update <CTID>`

## Importar desde Google Authenticator

Menú > Transferir cuentas > Exportar. Cada código QR contiene hasta 10 cuentas. Copia su texto (`otpauth-migration://...`) en Importar, o carga una captura donde el navegador sepa leer códigos QR (Chrome en Android/macOS, Edge). Borra las capturas después.

## Seguridad

- La frase de contraseña nunca sale de tu navegador. El servidor solo ve un token derivado de ella.
- Sin el token no hay bóveda: 5 intentos fallidos cada 5 minutos y luego bloqueo.
- Un código de configuración de un solo uso protege la creación de la primera bóveda.
- Cambiar la frase borra las 50 versiones antiguas.
- La página se bloquea tras 2 minutos de inactividad.

## Compruébalo tú mismo

```bash
nft list chain inet totp_saver output         # en el contenedor: "refused output" sigue en 0
bash scripts/build-release.sh v1.0.1          # mismo SHA-256 que la release de GitHub
bash tests/server.sh target/release/totp-saver   # 36 comprobaciones bajo strace, 0 connect()
```

## Límites

- Quien tome el control del contenedor en marcha podría modificar la página. El cifrado protege un disco o una copia robados.
- Si pierdes la frase, pierdes la bóveda. Guarda una exportación impresa en un lugar seguro.
- No está en community-scripts.org, que exige 6 meses y 1.000 estrellas. El instalador funciona igual.

MIT
