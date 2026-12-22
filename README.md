<p align="center"><img src="static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">
<b>English</b> · <a href="docs/README.fr.md">Français</a> · <a href="docs/README.es.md">Español</a> · <a href="docs/README.pt.md">Português</a> · <a href="docs/README.it.md">Italiano</a> · <a href="docs/README.de.md">Deutsch</a> · <a href="docs/README.ru.md">Русский</a> · <a href="docs/README.zh.md">中文</a> · <a href="docs/README.ja.md">日本語</a>
</p>

TOTP Saver keeps a copy of your two-factor codes on your own network. You import your Google Authenticator export or your `otpauth://` links, then read the same 6-digit codes in a browser, on your PC or your phone.

Your browser encrypts the vault with your passphrase before sending it. The server stores one encrypted line and nothing else.

- About 700 lines of Rust and 1,400 lines of JavaScript, HTML and CSS. You can read all of it in an hour.
- No crates: the Rust standard library plus Debian's `libsqlite3`. `cargo tree` lists the project alone.
- The server contains no code that opens a connection. The page may only talk to its own server (CSP `connect-src 'self'`). In the container, nftables drops and counts any packet that tries to leave.
- AES-256-GCM, with a key derived from your passphrase by PBKDF2-SHA256 (600,000 iterations) in your browser. A stolen disk or backup gives one encrypted line, without even the account names.
- 1 vCPU and 512 MB of RAM are enough. The service uses about 4 MB.
- 9 languages: English, French, Spanish, Portuguese, Italian, German, Russian, Chinese, Japanese. The page follows your browser language.

> Keep your authenticator app on your phone. TOTP Saver is a backup and a second place to read your codes.

## Install on Proxmox VE

On the Proxmox host, as root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Read [ct/totp-saver.sh](ct/totp-saver.sh) first. It is short and commented. The script:

1. asks for a container ID, a fixed IP, your reverse proxy IP and, if you want SSH, an admin IP;
2. downloads the release archive on the host and checks its SHA-256;
3. creates an unprivileged Debian 13 container (1 vCPU, 512 MB, 2 GB) with `libsqlite3-0`, `nftables` and `unattended-upgrades`;
4. installs the binary, the systemd service and the firewall, then prints a setup code.

Point your reverse proxy (HAProxy, Nginx, Caddy, Traefik...) to `http://<container IP>:8080` and serve it over HTTPS. Browsers disable WebCrypto on plain HTTP, even on a LAN. Open the HTTPS address, type the setup code, pick a passphrase of 5 or 6 random words and import your accounts.

To update: `bash totp-saver.sh update <CTID>`. The host downloads and checks the new release. The container still sends nothing out.

For an unattended install, set the answers as environment variables. The top of the script lists them.

## Import from Google Authenticator

In Google Authenticator, open the menu, then Transfer accounts > Export accounts. The app shows one QR code per 10 accounts.

- Scan the QR code with a reader that shows its text (`otpauth-migration://offline?data=...`) and paste the text in Import, one link per line.
- Chrome on Android and macOS, and Edge, can also read a QR code from an image: Import > image. The page decodes it locally and uploads nothing.

That QR code holds all your secrets in clear text. Delete the screenshots or photos afterwards, empty the trash, and pause photo backup while you do it.

## How it works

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

- The key and the token come from separate halves of the PBKDF2 output. Knowing the token tells you nothing about the key.
- The server sends the encrypted vault only to a client that presents the token. An attacker without your passphrase has to guess online, at 5 tries per 5 minutes.
- Only the holder of the one-time setup code can create the first vault. Nobody else on your network can claim a fresh instance.
- The server keeps the last 50 versions of the vault. A passphrase change deletes them, so an old leaked passphrase opens nothing. SQLite `secure_delete` overwrites the deleted pages.
- The page locks after 2 minutes without activity.

## Check it yourself

In the container:

```bash
nft list chain inet totp_saver output     # the "refused output" counter must stay at 0
ss -tnp                                   # only connections from your reverse proxy
strings /var/lib/totp-saver/vault.db | grep '^v1'   # encrypted lines only
```

The firewall lets out the `_apt` user, for Debian updates, and drops the rest, root and `totp-saver` included. Network commands you run yourself in the container will show up in that counter.

To rebuild the release and compare, in Debian 13 with `rustc cargo libsqlite3-dev`:

```bash
bash scripts/build-release.sh v1.0.0      # prints the SHA-256 of the archive and of the binary
```

The build is reproducible. You should get the hashes from `SHA256SUMS` in the GitHub release.

To run the tests, in Debian 13 with `nodejs curl sqlite3 strace` as well:

```bash
cargo test --offline                      # Rust unit tests
node tests/core.test.js                   # RFC 4226/6238 vectors, Google export, encryption, translations
bash tests/server.sh target/release/totp-saver   # 36 HTTP checks under strace, 0 connect()
```

## Limits

- You can audit this project. Debian, the Rust compiler and your browser are another matter.
- Your browser makes its own network calls (sync, safe browsing). The page cannot.
- An attacker who controls the running container could change the page and catch your passphrase the next time you open it. The firewall and the reverse-proxy-only rule make that hard. Encryption at rest protects a stolen disk or backup, not a live server under someone else's control.
- Lose your passphrase and you lose the vault. Keep another backup: a clear-text export, printed and locked away, works.
- community-scripts.org lists only projects older than 6 months with 1,000+ GitHub stars, so TOTP Saver is not part of it. The installer works the same way: one command on the host, one unprivileged LXC.

## Files

```
src/main.rs           HTTP routes, setup code, rate limit, connection limit
src/http.rs           minimal HTTP/1.1 parser and security headers
src/db.rs             SQLite through 12 libsqlite3 functions
static/core.js        base32, Google export parser, TOTP/HOTP, encryption (no DOM, no network)
static/app.js         interface (textContent only, never innerHTML)
static/i18n.js        translations
static/icon.svg       logo
packaging/            systemd service, nftables template
ct/totp-saver.sh      Proxmox VE installer and updater
scripts/build-release.sh   reproducible release build
tests/                Node and shell tests
docs/                 this README in 8 more languages
```

## License

MIT
