<p align="center"><img src="static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">Your 2FA codes, backed up on your own network.<br>Encrypted in your browser. Never online.</p>

<p align="center">
<a href="https://github.com/TukaLeHibou/totp-saver/releases/latest"><img src="https://img.shields.io/github/v/release/TukaLeHibou/totp-saver?color=black" alt="release"></a>
<a href="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml"><img src="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT"></a>
</p>

<p align="center">
<b>English</b> · <a href="docs/README.fr.md">Français</a> · <a href="docs/README.es.md">Español</a> · <a href="docs/README.pt.md">Português</a> · <a href="docs/README.it.md">Italiano</a> · <a href="docs/README.de.md">Deutsch</a> · <a href="docs/README.ru.md">Русский</a> · <a href="docs/README.zh.md">中文</a> · <a href="docs/README.ja.md">日本語</a>
</p>

| | |
|---|---|
| 🔒 **Encrypted in your browser** | AES-256-GCM, key from PBKDF2-SHA256 (600k). The server stores one encrypted line. |
| 🚫 **Never online** | No outbound code, CSP `connect-src 'self'`, and a firewall that drops and counts anything leaving. |
| 🔍 **Auditable** | ~700 lines of Rust, ~1,400 of JS/HTML/CSS, zero crates, reproducible build. |
| 🪶 **Light** | 1 vCPU, 512 MB RAM. The service uses ~4 MB. |
| 🌍 **9 languages** | EN, FR, ES, PT, IT, DE, RU, ZH, JA. |

> Keep your authenticator app. TOTP Saver is a backup.

## Install on Proxmox VE

On the host, as root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

The script creates an unprivileged Debian 13 LXC, checks the release SHA-256 and prints a setup code. Then:

1. point your reverse proxy to `http://<container IP>:8080` over **HTTPS** (browsers block WebCrypto on plain HTTP);
2. open the page, enter the setup code, choose a passphrase;
3. import your accounts.

Update: `bash totp-saver.sh update <CTID>`

## Import from Google Authenticator

Menu > Transfer accounts > Export. Each QR code holds up to 10 accounts. Copy its text (`otpauth-migration://...`) into Import, or load a screenshot where the browser can read QR codes (Chrome on Android/macOS, Edge). Delete the screenshots afterwards.

## Security

- The passphrase never leaves your browser. The server only sees a token derived from it.
- Without the token, no vault: 5 failed attempts per 5 minutes, then lockout.
- A one-time setup code protects the first vault creation.
- Changing the passphrase wipes the 50 old versions.
- The page locks after 2 minutes idle.

## Check it yourself

```bash
nft list chain inet totp_saver output         # in the container: "refused output" stays at 0
bash scripts/build-release.sh v1.0.1          # same SHA-256 as the GitHub release
bash tests/server.sh target/release/totp-saver   # 36 checks under strace, 0 connect()
```

## Limits

- Someone who takes over the running container could alter the page. Encryption protects a stolen disk or backup.
- Lose your passphrase and you lose the vault. Keep a printed export somewhere safe.
- Not on community-scripts.org: it requires 6 months and 1,000 stars. The installer works the same way.

MIT
