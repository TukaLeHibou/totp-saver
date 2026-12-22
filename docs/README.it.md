<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">I tuoi codici 2FA, salvati sulla tua rete.<br>Cifrati nel browser. Mai online.</p>

<p align="center">
<a href="https://github.com/TukaLeHibou/totp-saver/releases/latest"><img src="https://img.shields.io/github/v/release/TukaLeHibou/totp-saver?color=black" alt="release"></a>
<a href="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml"><img src="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT"></a>
</p>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <b>Italiano</b> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

| | |
|---|---|
| 🔒 **Cifrato nel browser** | AES-256-GCM, chiave da PBKDF2-SHA256 (600k). Il server conserva una riga cifrata. |
| 🚫 **Mai online** | Nessun codice in uscita, CSP `connect-src 'self'` e un firewall che blocca e conta ogni uscita. |
| 🔍 **Verificabile** | ~700 righe di Rust, ~1.400 di JS/HTML/CSS, zero crate, build riproducibile. |
| 🪶 **Leggero** | 1 vCPU, 512 MB di RAM. Il servizio usa ~4 MB. |
| 🌍 **9 lingue** | EN, FR, ES, PT, IT, DE, RU, ZH, JA. |

> Tieni la tua app di autenticazione. TOTP Saver è un backup.

## Installazione su Proxmox VE

Sull'host, come root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Lo script crea un LXC Debian 13 non privilegiato, verifica lo SHA-256 della release e mostra un codice di configurazione. Poi:

1. punta il reverse proxy su `http://<IP del container>:8080` in **HTTPS** (i browser bloccano WebCrypto su HTTP semplice);
2. apri la pagina, inserisci il codice di configurazione, scegli una passphrase;
3. importa i tuoi account.

Aggiornamento: `bash totp-saver.sh update <CTID>`

## Importare da Google Authenticator

Menu > Trasferisci account > Esporta. Ogni codice QR contiene fino a 10 account. Copia il suo testo (`otpauth-migration://...`) in Importa, oppure carica uno screenshot dove il browser sa leggere i QR (Chrome su Android/macOS, Edge). Poi cancella gli screenshot.

## Sicurezza

- La passphrase non lascia mai il browser. Il server vede solo un token derivato.
- Senza token, niente cassaforte: 5 tentativi falliti ogni 5 minuti, poi blocco.
- Un codice di configurazione monouso protegge la creazione della prima cassaforte.
- Cambiare passphrase cancella le 50 versioni precedenti.
- La pagina si blocca dopo 2 minuti di inattività.

## Verifica da solo

```bash
nft list chain inet totp_saver output         # nel container: "refused output" resta a 0
bash scripts/build-release.sh v1.0.1          # stesso SHA-256 della release GitHub
bash tests/server.sh target/release/totp-saver   # 36 controlli sotto strace, 0 connect()
```

## Limiti

- Chi prende il controllo del container in esecuzione potrebbe modificare la pagina. La cifratura protegge un disco o un backup rubati.
- Persa la passphrase, persa la cassaforte. Conserva un'esportazione stampata in un posto sicuro.
- Non è su community-scripts.org, che richiede 6 mesi e 1.000 stelle. L'installer funziona allo stesso modo.

MIT
