<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">
<a href="../README.md">English</a> · <b>Français</b> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

TOTP Saver garde une copie de vos codes à deux facteurs sur votre propre réseau. Vous importez votre export Google Authenticator ou vos liens `otpauth://`, puis vous lisez les mêmes codes à 6 chiffres dans un navigateur, sur votre PC ou votre téléphone.

Votre navigateur chiffre le coffre avec votre phrase de passe avant de l'envoyer. Le serveur stocke une ligne chiffrée, rien d'autre.

- Environ 700 lignes de Rust et 1 400 lignes de JavaScript, HTML et CSS. Vous pouvez tout lire en une heure.
- Aucune crate : la bibliothèque standard de Rust et le `libsqlite3` de Debian. `cargo tree` ne liste que le projet.
- Le serveur ne contient aucun code qui ouvre une connexion. La page ne peut parler qu'à son propre serveur (CSP `connect-src 'self'`). Dans le conteneur, nftables bloque et compte tout paquet qui tente de sortir.
- AES-256-GCM, avec une clé dérivée de votre phrase de passe par PBKDF2-SHA256 (600 000 itérations) dans votre navigateur. Un disque ou une sauvegarde volés donnent une ligne chiffrée, sans même le nom des comptes.
- 1 vCPU et 512 Mo de RAM suffisent. Le service utilise environ 4 Mo.
- 9 langues : anglais, français, espagnol, portugais, italien, allemand, russe, chinois, japonais. La page suit la langue de votre navigateur.

> Gardez votre application d'authentification sur votre téléphone. TOTP Saver est une sauvegarde et un second endroit où lire vos codes.

## Installation sur Proxmox VE

Sur l'hôte Proxmox, en root :

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Lisez d'abord [ct/totp-saver.sh](../ct/totp-saver.sh), il est court et commenté. Le script :

1. demande un ID de conteneur, une IP fixe, l'IP de votre reverse proxy et, si vous voulez SSH, une IP d'admin ;
2. télécharge l'archive de la release sur l'hôte et vérifie son SHA-256 ;
3. crée un conteneur Debian 13 non privilégié (1 vCPU, 512 Mo, 2 Go) avec `libsqlite3-0`, `nftables` et `unattended-upgrades` ;
4. installe le binaire, le service systemd et le pare-feu, puis affiche un code d'installation.

Faites pointer votre reverse proxy (HAProxy, Nginx, Caddy, Traefik...) vers `http://<IP du conteneur>:8080` et servez-le en HTTPS. Les navigateurs désactivent WebCrypto en HTTP simple, même sur un réseau local. Ouvrez l'adresse HTTPS, saisissez le code d'installation, choisissez une phrase de passe de 5 ou 6 mots au hasard et importez vos comptes.

Pour mettre à jour : `bash totp-saver.sh update <CTID>`. L'hôte télécharge et vérifie la nouvelle release. Le conteneur n'envoie toujours rien dehors.

Pour une installation sans questions, passez les réponses en variables d'environnement. Le haut du script les liste.

## Importer depuis Google Authenticator

Dans Google Authenticator, ouvrez le menu, puis Transférer des comptes > Exporter des comptes. L'application affiche un QR code par lot de 10 comptes.

- Scannez le QR code avec un lecteur qui affiche son texte (`otpauth-migration://offline?data=...`) et collez ce texte dans Importer, un lien par ligne.
- Chrome sur Android et macOS, et Edge, savent aussi lire un QR code depuis une image : Importer > image. La page le décode sur place et n'envoie rien.

Ce QR code contient tous vos secrets en clair. Supprimez ensuite les captures ou photos, videz la corbeille, et coupez la sauvegarde automatique des photos pendant l'opération.

## Fonctionnement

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

- La clé et le jeton viennent de deux moitiés distinctes de la sortie PBKDF2. Connaître le jeton n'apprend rien sur la clé.
- Le serveur n'envoie le coffre chiffré qu'au client qui présente le jeton. Sans votre phrase de passe, un attaquant doit deviner en ligne, à 5 essais par 5 minutes.
- Seul le détenteur du code d'installation à usage unique peut créer le premier coffre. Personne d'autre sur votre réseau ne peut s'approprier une instance neuve.
- Le serveur garde les 50 dernières versions du coffre. Un changement de phrase de passe les efface : une ancienne phrase qui aurait fuité n'ouvre plus rien. SQLite `secure_delete` écrase les pages supprimées.
- La page se verrouille après 2 minutes sans activité.

## Vérifier vous-même

Dans le conteneur :

```bash
nft list chain inet totp_saver output     # le compteur "refused output" doit rester à 0
ss -tnp                                   # seulement des connexions venant du reverse proxy
strings /var/lib/totp-saver/vault.db | grep '^v1'   # uniquement des lignes chiffrées
```

Le pare-feu laisse sortir l'utilisateur `_apt`, pour les mises à jour Debian, et bloque le reste, root et `totp-saver` compris. Les commandes réseau que vous lancez vous-même dans le conteneur apparaîtront dans ce compteur.

Pour reconstruire la release et comparer, dans Debian 13 avec `rustc cargo libsqlite3-dev` :

```bash
bash scripts/build-release.sh v1.0.0      # affiche le SHA-256 de l'archive et du binaire
```

Le build est reproductible. Vous devez obtenir les empreintes du fichier `SHA256SUMS` de la release GitHub.

Pour lancer les tests, dans Debian 13 avec en plus `nodejs curl sqlite3 strace` :

```bash
cargo test --offline                      # tests unitaires Rust
node tests/core.test.js                   # vecteurs RFC 4226/6238, export Google, chiffrement, traductions
bash tests/server.sh target/release/totp-saver   # 36 vérifications HTTP sous strace, 0 connect()
```

## Limites

- Vous pouvez auditer ce projet. Debian, le compilateur Rust et votre navigateur, c'est une autre affaire.
- Votre navigateur fait ses propres appels réseau (synchronisation, navigation sécurisée). La page, non.
- Un attaquant qui contrôle le conteneur en marche pourrait modifier la page et capter votre phrase de passe à la prochaine ouverture. Le pare-feu et la règle "reverse proxy seulement" rendent ça difficile. Le chiffrement au repos protège un disque ou une sauvegarde volés, pas un serveur actif aux mains de quelqu'un d'autre.
- Si vous perdez votre phrase de passe, vous perdez le coffre. Gardez une autre sauvegarde : un export en clair, imprimé et rangé sous clé, fait l'affaire.
- community-scripts.org ne référence que des projets de plus de 6 mois avec plus de 1 000 étoiles GitHub, donc TOTP Saver n'en fait pas partie. L'installateur fonctionne de la même façon : une commande sur l'hôte, un LXC non privilégié.

## Fichiers

```
src/main.rs           routes HTTP, code d'installation, limite d'essais, limite de connexions
src/http.rs           analyseur HTTP/1.1 minimal et en-têtes de sécurité
src/db.rs             SQLite via 12 fonctions de libsqlite3
static/core.js        base32, lecture de l'export Google, TOTP/HOTP, chiffrement (sans DOM, sans réseau)
static/app.js         interface (textContent uniquement, jamais innerHTML)
static/i18n.js        traductions
static/icon.svg       logo
packaging/            service systemd, modèle nftables
ct/totp-saver.sh      installateur et outil de mise à jour Proxmox VE
scripts/build-release.sh   build reproductible de la release
tests/                tests Node et shell
docs/                 ce README dans 8 autres langues
```

## Licence

MIT
