<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">Deine 2FA-Codes, gesichert im eigenen Netz.<br>Im Browser verschlüsselt. Nie online.</p>

<p align="center">
<a href="https://github.com/TukaLeHibou/totp-saver/releases/latest"><img src="https://img.shields.io/github/v/release/TukaLeHibou/totp-saver?color=black" alt="release"></a>
<a href="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml"><img src="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT"></a>
</p>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <b>Deutsch</b> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

| | |
|---|---|
| 🔒 **Im Browser verschlüsselt** | AES-256-GCM, Schlüssel per PBKDF2-SHA256 (600k). Der Server speichert eine verschlüsselte Zeile. |
| 🚫 **Nie online** | Kein ausgehender Code, CSP `connect-src 'self'` und eine Firewall, die jeden Ausgang verwirft und zählt. |
| 🔍 **Prüfbar** | ~700 Zeilen Rust, ~1.400 JS/HTML/CSS, null Crates, reproduzierbarer Build. |
| 🪶 **Leicht** | 1 vCPU, 512 MB RAM. Der Dienst braucht ~4 MB. |
| 🌍 **9 Sprachen** | EN, FR, ES, PT, IT, DE, RU, ZH, JA. |

> Behalte deine Authenticator-App. TOTP Saver ist eine Sicherung.

## Installation auf Proxmox VE

Auf dem Host, als root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Das Skript erstellt einen unprivilegierten Debian-13-LXC, prüft das SHA-256 des Releases und zeigt einen Einrichtungscode. Danach:

1. richte deinen Reverse Proxy über **HTTPS** auf `http://<Container-IP>:8080` (Browser sperren WebCrypto über reines HTTP);
2. öffne die Seite, gib den Einrichtungscode ein, wähle eine Passphrase;
3. importiere deine Konten.

Update: `bash totp-saver.sh update <CTID>`

## Import aus Google Authenticator

Menü > Konten übertragen > Exportieren. Jeder QR-Code enthält bis zu 10 Konten. Kopiere seinen Text (`otpauth-migration://...`) in Import, oder lade einen Screenshot in einem Browser, der QR-Codes liest (Chrome auf Android/macOS, Edge). Lösche die Screenshots danach.

## Sicherheit

- Die Passphrase verlässt nie deinen Browser. Der Server sieht nur einen daraus abgeleiteten Token.
- Ohne Token kein Tresor: 5 Fehlversuche pro 5 Minuten, dann Sperre.
- Ein Einmal-Einrichtungscode schützt das Anlegen des ersten Tresors.
- Ein Passphrase-Wechsel löscht die 50 alten Versionen.
- Die Seite sperrt sich nach 2 Minuten Inaktivität.

## Selbst prüfen

```bash
nft list chain inet totp_saver output         # im Container: "refused output" bleibt bei 0
bash scripts/build-release.sh v1.0.1          # gleiches SHA-256 wie das GitHub-Release
bash tests/server.sh target/release/totp-saver   # 36 Prüfungen unter strace, 0 connect()
```

## Grenzen

- Wer den laufenden Container übernimmt, könnte die Seite ändern. Die Verschlüsselung schützt eine gestohlene Platte oder Sicherung.
- Passphrase verloren, Tresor verloren. Bewahre einen ausgedruckten Export sicher auf.
- Nicht auf community-scripts.org, das 6 Monate und 1.000 Sterne verlangt. Der Installer funktioniert genauso.

MIT
