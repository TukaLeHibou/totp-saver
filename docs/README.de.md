<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <b>Deutsch</b> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

TOTP Saver hält eine Kopie deiner Zwei-Faktor-Codes in deinem eigenen Netz. Du importierst deinen Google-Authenticator-Export oder deine `otpauth://`-Links und liest dieselben 6-stelligen Codes im Browser, am PC oder auf dem Handy.

Dein Browser verschlüsselt den Tresor mit deiner Passphrase, bevor er ihn sendet. Der Server speichert eine verschlüsselte Zeile und sonst nichts.

- Etwa 700 Zeilen Rust und 1.400 Zeilen JavaScript, HTML und CSS. Du kannst alles in einer Stunde lesen.
- Keine Crates: die Rust-Standardbibliothek und Debians `libsqlite3`. `cargo tree` zeigt nur das Projekt selbst.
- Der Server enthält keinen Code, der eine Verbindung öffnet. Die Seite darf nur mit ihrem eigenen Server sprechen (CSP `connect-src 'self'`). Im Container verwirft und zählt nftables jedes Paket, das hinaus will.
- AES-256-GCM, mit einem Schlüssel, den dein Browser per PBKDF2-SHA256 (600.000 Iterationen) aus deiner Passphrase ableitet. Eine gestohlene Platte oder Sicherung liefert eine verschlüsselte Zeile, nicht einmal die Kontonamen.
- 1 vCPU und 512 MB RAM reichen. Der Dienst braucht etwa 4 MB.
- 9 Sprachen: Englisch, Französisch, Spanisch, Portugiesisch, Italienisch, Deutsch, Russisch, Chinesisch, Japanisch. Die Seite folgt der Sprache deines Browsers.

> Behalte deine Authenticator-App auf dem Handy. TOTP Saver ist eine Sicherung und ein zweiter Ort, an dem du deine Codes liest.

## Installation auf Proxmox VE

Auf dem Proxmox-Host, als root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Lies zuerst [ct/totp-saver.sh](../ct/totp-saver.sh), es ist kurz und kommentiert. Das Skript:

1. fragt nach einer Container-ID, einer festen IP, der IP deines Reverse Proxys und, falls du SSH willst, einer Admin-IP;
2. lädt das Release-Archiv auf den Host und prüft dessen SHA-256;
3. erstellt einen unprivilegierten Debian-13-Container (1 vCPU, 512 MB, 2 GB) mit `libsqlite3-0`, `nftables` und `unattended-upgrades`;
4. installiert Binary, systemd-Dienst und Firewall und zeigt danach einen Einrichtungscode.

Richte deinen Reverse Proxy (HAProxy, Nginx, Caddy, Traefik...) auf `http://<Container-IP>:8080` und liefere ihn über HTTPS aus. Browser schalten WebCrypto über reines HTTP ab, auch im LAN. Öffne die HTTPS-Adresse, gib den Einrichtungscode ein, wähle eine Passphrase aus 5 oder 6 zufälligen Wörtern und importiere deine Konten.

Aktualisieren: `bash totp-saver.sh update <CTID>`. Der Host lädt und prüft das neue Release. Der Container sendet weiterhin nichts nach draußen.

Für eine Installation ohne Rückfragen übergibst du die Antworten als Umgebungsvariablen. Der Kopf des Skripts listet sie auf.

## Import aus Google Authenticator

Öffne in Google Authenticator das Menü, dann Konten übertragen > Konten exportieren. Die App zeigt einen QR-Code pro 10 Konten.

- Scanne den QR-Code mit einem Leser, der den Text anzeigt (`otpauth-migration://offline?data=...`), und füge den Text unter Import ein, ein Link pro Zeile.
- Chrome auf Android und macOS sowie Edge lesen einen QR-Code auch aus einem Bild: Import > Bild. Die Seite dekodiert ihn lokal und lädt nichts hoch.

Dieser QR-Code enthält alle deine Geheimnisse im Klartext. Lösche danach Screenshots oder Fotos, leere den Papierkorb und pausiere währenddessen die automatische Foto-Sicherung.

## So funktioniert es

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

- Schlüssel und Token stammen aus zwei getrennten Hälften der PBKDF2-Ausgabe. Wer den Token kennt, erfährt nichts über den Schlüssel.
- Der Server schickt den verschlüsselten Tresor nur an einen Client, der den Token vorlegt. Ohne deine Passphrase muss ein Angreifer online raten, mit 5 Versuchen pro 5 Minuten.
- Nur wer den Einmal-Einrichtungscode hat, kann den ersten Tresor anlegen. Niemand sonst in deinem Netz kann eine frische Instanz übernehmen.
- Der Server hält die letzten 50 Versionen des Tresors. Ein Passphrase-Wechsel löscht sie, eine alte, geleakte Passphrase öffnet also nichts mehr. SQLite `secure_delete` überschreibt die gelöschten Seiten.
- Die Seite sperrt sich nach 2 Minuten ohne Aktivität.

## Selbst prüfen

Im Container:

```bash
nft list chain inet totp_saver output     # der Zähler "refused output" muss bei 0 bleiben
ss -tnp                                   # nur Verbindungen vom Reverse Proxy
strings /var/lib/totp-saver/vault.db | grep '^v1'   # nur verschlüsselte Zeilen
```

Die Firewall lässt den Benutzer `_apt` hinaus, für Debian-Updates, und verwirft den Rest, root und `totp-saver` eingeschlossen. Netzwerkbefehle, die du selbst im Container startest, tauchen in diesem Zähler auf.

Um das Release neu zu bauen und zu vergleichen, in Debian 13 mit `rustc cargo libsqlite3-dev`:

```bash
bash scripts/build-release.sh v1.0.0      # zeigt das SHA-256 des Archivs und des Binarys
```

Der Build ist reproduzierbar. Du solltest die Hashes aus `SHA256SUMS` im GitHub-Release erhalten.

Für die Tests, in Debian 13 zusätzlich mit `nodejs curl sqlite3 strace`:

```bash
cargo test --offline                      # Rust-Unit-Tests
node tests/core.test.js                   # RFC-4226/6238-Vektoren, Google-Export, Verschlüsselung, Übersetzungen
bash tests/server.sh target/release/totp-saver   # 36 HTTP-Prüfungen unter strace, 0 connect()
```

## Grenzen

- Dieses Projekt kannst du prüfen. Debian, den Rust-Compiler und deinen Browser nicht in einer Stunde.
- Dein Browser macht eigene Netzwerkaufrufe (Sync, Safe Browsing). Die Seite kann das nicht.
- Wer den laufenden Container kontrolliert, könnte die Seite ändern und deine Passphrase beim nächsten Öffnen abgreifen. Die Firewall und die Regel "nur der Reverse Proxy" erschweren das. Die Verschlüsselung im Ruhezustand schützt eine gestohlene Platte oder Sicherung, keinen laufenden Server in fremder Hand.
- Verlierst du die Passphrase, ist der Tresor weg. Halte eine zweite Sicherung bereit: ein Klartext-Export, ausgedruckt und weggeschlossen, genügt.
- community-scripts.org nimmt nur Projekte auf, die älter als 6 Monate sind und über 1.000 GitHub-Sterne haben, daher ist TOTP Saver dort nicht gelistet. Der Installer arbeitet genauso: ein Befehl auf dem Host, ein unprivilegierter LXC.

## Dateien

```
src/main.rs           HTTP-Routen, Einrichtungscode, Versuchslimit, Verbindungslimit
src/http.rs           minimaler HTTP/1.1-Parser und Sicherheits-Header
src/db.rs             SQLite über 12 Funktionen von libsqlite3
static/core.js        base32, Leser für den Google-Export, TOTP/HOTP, Verschlüsselung (kein DOM, kein Netz)
static/app.js         Oberfläche (nur textContent, nie innerHTML)
static/i18n.js        Übersetzungen
static/icon.svg       Logo
packaging/            systemd-Dienst, nftables-Vorlage
ct/totp-saver.sh      Installer und Updater für Proxmox VE
scripts/build-release.sh   reproduzierbarer Release-Build
tests/                Node- und Shell-Tests
docs/                 dieses README in 8 weiteren Sprachen
```

## Lizenz

MIT
