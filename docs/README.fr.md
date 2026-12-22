<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">Vos codes 2FA, sauvegardés sur votre propre réseau.<br>Chiffrés dans votre navigateur. Jamais en ligne.</p>

<p align="center">
<a href="https://github.com/TukaLeHibou/totp-saver/releases/latest"><img src="https://img.shields.io/github/v/release/TukaLeHibou/totp-saver?color=black" alt="release"></a>
<a href="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml"><img src="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT"></a>
</p>

<p align="center">
<a href="../README.md">English</a> · <b>Français</b> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

| | |
|---|---|
| 🔒 **Chiffré dans le navigateur** | AES-256-GCM, clé issue de PBKDF2-SHA256 (600k). Le serveur stocke une ligne chiffrée. |
| 🚫 **Jamais en ligne** | Aucun code sortant, CSP `connect-src 'self'`, et un pare-feu qui bloque et compte toute sortie. |
| 🔍 **Auditable** | ~700 lignes de Rust, ~1 400 de JS/HTML/CSS, zéro crate, build reproductible. |
| 🪶 **Léger** | 1 vCPU, 512 Mo de RAM. Le service utilise ~4 Mo. |
| 🌍 **9 langues** | EN, FR, ES, PT, IT, DE, RU, ZH, JA. |

> Gardez votre appli d'authentification. TOTP Saver est une sauvegarde.

## Installation sur Proxmox VE

Sur l'hôte, en root :

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Le script crée un LXC Debian 13 non privilégié, vérifie le SHA-256 de la release et affiche un code d'installation. Ensuite :

1. faites pointer votre reverse proxy vers `http://<IP du conteneur>:8080` en **HTTPS** (les navigateurs bloquent WebCrypto en HTTP simple) ;
2. ouvrez la page, saisissez le code d'installation, choisissez une phrase de passe ;
3. importez vos comptes.

Mise à jour : `bash totp-saver.sh update <CTID>`

## Importer depuis Google Authenticator

Menu > Transférer des comptes > Exporter. Chaque QR code contient jusqu'à 10 comptes. Copiez son texte (`otpauth-migration://...`) dans Importer, ou chargez une capture là où le navigateur sait lire les QR codes (Chrome sur Android/macOS, Edge). Supprimez les captures ensuite.

## Sécurité

- La phrase de passe ne quitte jamais votre navigateur. Le serveur ne voit qu'un jeton qui en dérive.
- Sans le jeton, pas de coffre : 5 essais ratés par 5 minutes, puis blocage.
- Un code d'installation à usage unique protège la création du premier coffre.
- Changer de phrase de passe efface les 50 anciennes versions.
- La page se verrouille après 2 minutes d'inactivité.

## Vérifier vous-même

```bash
nft list chain inet totp_saver output         # dans le conteneur : "refused output" reste à 0
bash scripts/build-release.sh v1.0.1          # même SHA-256 que la release GitHub
bash tests/server.sh target/release/totp-saver   # 36 vérifications sous strace, 0 connect()
```

## Limites

- Quelqu'un qui prend la main sur le conteneur en marche pourrait modifier la page. Le chiffrement protège un disque ou une sauvegarde volés.
- Phrase de passe perdue, coffre perdu. Gardez un export imprimé en lieu sûr.
- Absent de community-scripts.org, qui exige 6 mois et 1 000 étoiles. L'installateur fonctionne pareil.

MIT
