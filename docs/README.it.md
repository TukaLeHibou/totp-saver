<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <b>Italiano</b> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

TOTP Saver conserva una copia dei tuoi codici a due fattori sulla tua rete. Importi l'esportazione di Google Authenticator o i tuoi link `otpauth://` e leggi gli stessi codici a 6 cifre in un browser, dal PC o dal telefono.

Il tuo browser cifra la cassaforte con la tua passphrase prima di inviarla. Il server conserva una riga cifrata e nient'altro.

- Circa 700 righe di Rust e 1.400 di JavaScript, HTML e CSS. Puoi leggere tutto in un'ora.
- Nessuna crate: la libreria standard di Rust e la `libsqlite3` di Debian. `cargo tree` mostra solo il progetto.
- Il server non contiene codice che apra una connessione. La pagina può parlare solo con il proprio server (CSP `connect-src 'self'`). Nel container, nftables blocca e conta ogni pacchetto che prova a uscire.
- AES-256-GCM, con una chiave derivata dalla tua passphrase tramite PBKDF2-SHA256 (600.000 iterazioni) nel browser. Un disco o un backup rubati danno una riga cifrata, senza nemmeno i nomi degli account.
- Bastano 1 vCPU e 512 MB di RAM. Il servizio usa circa 4 MB.
- 9 lingue: inglese, francese, spagnolo, portoghese, italiano, tedesco, russo, cinese e giapponese. La pagina segue la lingua del browser.

> Tieni l'app di autenticazione sul telefono. TOTP Saver è un backup e un secondo posto dove leggere i codici.

## Installazione su Proxmox VE

Sull'host Proxmox, come root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Leggi prima [ct/totp-saver.sh](../ct/totp-saver.sh): è breve e commentato. Lo script:

1. chiede un ID del container, un IP fisso, l'IP del tuo reverse proxy e, se vuoi SSH, un IP di amministrazione;
2. scarica l'archivio della release sull'host e ne verifica lo SHA-256;
3. crea un container Debian 13 non privilegiato (1 vCPU, 512 MB, 2 GB) con `libsqlite3-0`, `nftables` e `unattended-upgrades`;
4. installa il binario, il servizio systemd e il firewall, poi mostra un codice di configurazione.

Punta il tuo reverse proxy (HAProxy, Nginx, Caddy, Traefik...) su `http://<IP del container>:8080` e servilo in HTTPS. I browser disattivano WebCrypto su HTTP semplice, anche in LAN. Apri l'indirizzo HTTPS, inserisci il codice di configurazione, scegli una passphrase di 5 o 6 parole casuali e importa i tuoi account.

Per aggiornare: `bash totp-saver.sh update <CTID>`. L'host scarica e verifica la nuova release. Il container continua a non mandare nulla all'esterno.

Per un'installazione senza domande, passa le risposte come variabili d'ambiente. L'inizio dello script le elenca.

## Importare da Google Authenticator

In Google Authenticator apri il menu, poi Trasferisci account > Esporta account. L'app mostra un codice QR ogni 10 account.

- Scansiona il codice QR con un lettore che ne mostri il testo (`otpauth-migration://offline?data=...`) e incolla il testo in Importa, un link per riga.
- Chrome su Android e macOS, ed Edge, leggono anche un codice QR da un'immagine: Importa > immagine. La pagina lo decodifica in locale e non carica nulla.

Quel codice QR contiene tutti i tuoi segreti in chiaro. Dopo, cancella screenshot o foto, svuota il cestino e metti in pausa il backup automatico delle foto durante l'operazione.

## Come funziona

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

- La chiave e il token vengono da due metà distinte dell'output di PBKDF2. Conoscere il token non rivela nulla della chiave.
- Il server invia la cassaforte cifrata solo al client che presenta il token. Senza la tua passphrase, un attaccante deve indovinare online, a 5 tentativi ogni 5 minuti.
- Solo chi ha il codice di configurazione monouso può creare la prima cassaforte. Nessun altro sulla tua rete può appropriarsi di un'istanza nuova.
- Il server conserva le ultime 50 versioni della cassaforte. Cambiare passphrase le cancella, quindi una vecchia passphrase trapelata non apre più nulla. `secure_delete` di SQLite sovrascrive le pagine cancellate.
- La pagina si blocca dopo 2 minuti di inattività.

## Verifica da solo

Nel container:

```bash
nft list chain inet totp_saver output     # il contatore "refused output" deve restare a 0
ss -tnp                                   # solo connessioni dal reverse proxy
strings /var/lib/totp-saver/vault.db | grep '^v1'   # solo righe cifrate
```

Il firewall lascia uscire l'utente `_apt`, per gli aggiornamenti Debian, e blocca il resto, root e `totp-saver` compresi. I comandi di rete che lanci tu nel container compariranno in quel contatore.

Per ricompilare la release e confrontare, in Debian 13 con `rustc cargo libsqlite3-dev`:

```bash
bash scripts/build-release.sh v1.0.0      # mostra lo SHA-256 dell'archivio e del binario
```

La compilazione è riproducibile. Dovresti ottenere gli hash di `SHA256SUMS` nella release GitHub.

Per eseguire i test, in Debian 13 con in più `nodejs curl sqlite3 strace`:

```bash
cargo test --offline                      # test unitari Rust
node tests/core.test.js                   # vettori RFC 4226/6238, esportazione Google, cifratura, traduzioni
bash tests/server.sh target/release/totp-saver   # 36 controlli HTTP sotto strace, 0 connect()
```

## Limiti

- Puoi verificare questo progetto. Debian, il compilatore Rust e il tuo browser sono un altro discorso.
- Il tuo browser fa le sue chiamate di rete (sincronizzazione, navigazione sicura). La pagina no.
- Un attaccante che controlla il container in esecuzione potrebbe modificare la pagina e catturare la tua passphrase alla prossima apertura. Il firewall e la regola "solo reverse proxy" lo rendono difficile. La cifratura a riposo protegge un disco o un backup rubati, non un server attivo in mano ad altri.
- Se perdi la passphrase, perdi la cassaforte. Tieni un altro backup: un'esportazione in chiaro, stampata e chiusa a chiave, va bene.
- community-scripts.org include solo progetti con più di 6 mesi e oltre 1.000 stelle su GitHub, quindi TOTP Saver non ne fa parte. L'installer funziona allo stesso modo: un comando sull'host, un LXC non privilegiato.

## File

```
src/main.rs           route HTTP, codice di configurazione, limite di tentativi, limite di connessioni
src/http.rs           parser HTTP/1.1 minimo e header di sicurezza
src/db.rs             SQLite tramite 12 funzioni di libsqlite3
static/core.js        base32, lettore dell'esportazione Google, TOTP/HOTP, cifratura (senza DOM, senza rete)
static/app.js         interfaccia (solo textContent, mai innerHTML)
static/i18n.js        traduzioni
static/icon.svg       logo
packaging/            servizio systemd, modello nftables
ct/totp-saver.sh      installer e aggiornamento per Proxmox VE
scripts/build-release.sh   build riproducibile della release
tests/                test Node e shell
docs/                 questo README in altre 8 lingue
```

## Licenza

MIT
