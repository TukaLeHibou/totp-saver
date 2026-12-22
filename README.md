# TOTP Saver

A self-hosted backup of your two-factor (TOTP) codes that you can audit in an hour and that never talks to the internet.

Import your Google Authenticator export (or any `otpauth://` link), and get the same 6-digit codes in your browser, from your PC or your phone, on your own network. The vault is encrypted in the browser with your passphrase: the server only ever stores an encrypted blob.

- **Small enough to read**: about 700 lines of Rust and 1,400 lines of plain JavaScript, HTML and CSS. No framework, no build step for the page.
- **No dependencies**: the Rust standard library and the system SQLite (`libsqlite3` from Debian). `cargo tree` shows nothing but the project.
- **No outbound connections**: the server has no code that opens a connection. The page can only talk to its own server (CSP `connect-src 'self'`). The container firewall drops everything that tries to go out and counts it.
- **Encrypted at rest**: AES-256-GCM, key derived from your passphrase with PBKDF2-SHA256 (600,000 iterations), in the browser. Steal the container or its backup and you get one encrypted line, not even the list of your accounts.
- **Light**: runs on 1 vCPU and 512 MB of RAM, uses about 4 MB. The heavy key derivation runs in your browser.
- **9 languages**: English, French, Spanish, Portuguese, Italian, German, Russian, Chinese, Japanese (browser language by default).

> TOTP Saver is a backup and a second place to read your codes. Keep your authenticator app on your phone.

## Install on Proxmox VE

On the Proxmox host, as root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Read the script first: it is short and commented ([ct/totp-saver.sh](ct/totp-saver.sh)). It:

1. asks for the container ID, a fixed IP, your reverse proxy IP and (optionally) an admin IP for SSH;
2. downloads the release archive **on the host** and checks its SHA-256;
3. creates an unprivileged Debian 13 container (1 vCPU, 512 MB, 2 GB), installs `libsqlite3-0`, `nftables` and `unattended-upgrades`;
4. installs the binary, the hardened systemd service and the firewall, then prints the **setup code**.

Then point your reverse proxy (HAProxy, Nginx, Caddy, Traefik...) to `http://<container IP>:8080` **over HTTPS**. Browsers refuse to run WebCrypto on plain HTTP, so HTTPS is required, even on a LAN. Open the address, enter the setup code, choose a long passphrase (5-6 random words), import your accounts.

Update: `bash totp-saver.sh update <CTID>` (the host downloads and checks the new release, the container still never goes out).

Every question can be answered in advance with environment variables, for a non-interactive install: see the top of the script.

## Import from Google Authenticator

In Google Authenticator: menu > Transfer accounts > Export accounts. It shows one QR code per 10 accounts.

- **Paste the link**: scan the QR with any QR reader that shows the text (`otpauth-migration://offline?data=...`) and paste it in Import. One link per line.
- **Or read the image**: on browsers that support it (Chrome on Android and macOS, Edge), Import > image reads the QR code locally, nothing is uploaded.

The export QR code contains all your secrets in clear text. Delete the screenshots or photos afterwards (and empty the trash), and pause automatic photo backup while you do it.

## How it works

```
Browser (your passphrase never leaves it)            Container
  PBKDF2-SHA256, 600k iterations                    totp-saver (Rust, user totp-saver)
   ├─ 256 bits: AES-256-GCM key ── encrypts ──┐       │
   └─ 256 bits: token (proof of passphrase)   │       │  SQLite: encrypted vault + token
                                              ▼       │
  GET  /api/status   salt + iterations  ◄──────────── public
  GET  /api/vault    encrypted vault    ◄──────────── token required, 5 failures / 5 min
  PUT  /api/vault    encrypted vault    ────────────► token required (setup code the first time)
```

- The two halves of the PBKDF2 output are independent: the token does not reveal the AES key.
- The encrypted vault is only sent to whoever presents the token. Without the passphrase, guessing has to be done online, and the server allows 5 failures per 5 minutes.
- The first vault can only be created with the one-time setup code printed by the installer, so nobody on your network can claim an empty instance.
- The server keeps the last 50 versions of the vault. Changing the passphrase deletes them, so a leaked old passphrase opens nothing. SQLite `secure_delete` overwrites deleted data.
- The page locks itself after 2 minutes without activity.

## Check it yourself

Inside the container:

```bash
nft list chain inet totp_saver output     # "refused output" counter: must stay at 0
ss -tnp                                   # only connections from your reverse proxy
strings /var/lib/totp-saver/vault.db | grep '^v1'   # encrypted lines only
```

The firewall lets out only the `_apt` user (Debian updates). Everything else, including root and the `totp-saver` user, is dropped and counted. If you run commands that use the network inside the container yourself, they will show up in that counter too.

Rebuild the release and compare: in a Debian 13 environment with `rustc cargo libsqlite3-dev`,

```bash
bash scripts/build-release.sh v1.0.0      # prints the SHA-256 of the archive and of the binary
```

The build is reproducible: you should get the same SHA-256 as `SHA256SUMS` in the GitHub release.

Run the tests (Debian 13, plus `nodejs curl sqlite3 strace`):

```bash
cargo test --offline                      # Rust unit tests
node tests/core.test.js                   # RFC 4226/6238 vectors, Google export, encryption, translations
bash tests/server.sh target/release/totp-saver   # 35 HTTP checks under strace: 0 connect()
```

## Limits

- You can audit this project, not Debian, the Rust compiler or your browser.
- Your browser makes its own network calls (sync, safe browsing...). The page itself cannot.
- If someone takes control of the running container, they could change the page to capture your passphrase the next time you open it. The firewall and the "reverse proxy only" rule are there to make that hard. Encryption at rest protects a stolen disk or backup, not a compromised live server.
- If you lose your passphrase, the vault is lost. Keep a backup of your accounts elsewhere (Export in clear text, printed and stored safely, is one option).
- Not an official community-scripts.org script: their catalog only accepts projects that are at least 6 months old with 1,000+ GitHub stars. The installer follows the same idea (one command on the host, unprivileged LXC).

## Files

```
src/main.rs           HTTP routes, setup code, rate limit, connection limit
src/http.rs           minimal HTTP/1.1 parser and security headers
src/db.rs             SQLite through 12 libsqlite3 functions
static/core.js        base32, Google export parser, TOTP/HOTP, encryption (no DOM, no network)
static/app.js         interface (textContent only, never innerHTML)
static/i18n.js        translations
packaging/            systemd service, nftables template
ct/totp-saver.sh      Proxmox VE installer and updater
scripts/build-release.sh   reproducible release build
tests/                Node and shell tests
```

## License

MIT
