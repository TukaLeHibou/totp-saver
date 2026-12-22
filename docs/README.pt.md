<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <b>Português</b> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

O TOTP Saver guarda uma cópia dos seus códigos de dois fatores na sua própria rede. Você importa a exportação do Google Authenticator ou os seus links `otpauth://` e lê os mesmos códigos de 6 dígitos num navegador, no PC ou no telemóvel.

O seu navegador cifra o cofre com a sua frase-passe antes de o enviar. O servidor guarda uma linha cifrada e mais nada.

- Cerca de 700 linhas de Rust e 1.400 de JavaScript, HTML e CSS. Dá para ler tudo numa hora.
- Nenhuma crate: a biblioteca padrão do Rust e a `libsqlite3` do Debian. `cargo tree` mostra apenas o projeto.
- O servidor não contém código que abra uma ligação. A página só pode falar com o próprio servidor (CSP `connect-src 'self'`). No contentor, o nftables bloqueia e conta qualquer pacote que tente sair.
- AES-256-GCM, com uma chave derivada da sua frase-passe por PBKDF2-SHA256 (600.000 iterações) no navegador. Um disco ou uma cópia de segurança roubados dão uma linha cifrada, sem sequer os nomes das contas.
- 1 vCPU e 512 MB de RAM chegam. O serviço usa cerca de 4 MB.
- 9 idiomas: inglês, francês, espanhol, português, italiano, alemão, russo, chinês e japonês. A página segue o idioma do navegador.

> Mantenha a sua aplicação de autenticação no telemóvel. O TOTP Saver é uma cópia de segurança e um segundo sítio para ler os seus códigos.

## Instalação no Proxmox VE

No host Proxmox, como root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Leia primeiro [ct/totp-saver.sh](../ct/totp-saver.sh): é curto e comentado. O script:

1. pede um ID de contentor, um IP fixo, o IP do seu proxy reverso e, se quiser SSH, um IP de administração;
2. descarrega o arquivo da release no host e verifica o SHA-256;
3. cria um contentor Debian 13 sem privilégios (1 vCPU, 512 MB, 2 GB) com `libsqlite3-0`, `nftables` e `unattended-upgrades`;
4. instala o binário, o serviço systemd e a firewall, e mostra um código de configuração.

Aponte o seu proxy reverso (HAProxy, Nginx, Caddy, Traefik...) para `http://<IP do contentor>:8080` e sirva-o em HTTPS. Os navegadores desativam o WebCrypto em HTTP simples, mesmo numa rede local. Abra o endereço HTTPS, introduza o código de configuração, escolha uma frase de 5 ou 6 palavras ao acaso e importe as suas contas.

Para atualizar: `bash totp-saver.sh update <CTID>`. O host descarrega e verifica a nova release. O contentor continua sem enviar nada para fora.

Para uma instalação sem perguntas, passe as respostas como variáveis de ambiente. O topo do script lista-as.

## Importar do Google Authenticator

No Google Authenticator, abra o menu e depois Transferir contas > Exportar contas. A aplicação mostra um código QR por cada 10 contas.

- Leia o código QR com um leitor que mostre o texto (`otpauth-migration://offline?data=...`) e cole esse texto em Importar, um link por linha.
- O Chrome no Android e no macOS, e o Edge, também leem um código QR a partir de uma imagem: Importar > imagem. A página descodifica-o localmente e não envia nada.

Esse código QR contém todos os seus segredos em claro. Apague depois as capturas ou fotos, esvazie o lixo e pause a cópia automática de fotos enquanto o faz.

## Como funciona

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

- A chave e o token vêm de duas metades distintas da saída do PBKDF2. Conhecer o token não revela nada sobre a chave.
- O servidor só envia o cofre cifrado ao cliente que apresenta o token. Sem a sua frase-passe, um atacante tem de adivinhar online, a 5 tentativas por 5 minutos.
- Só quem tem o código de configuração de uso único pode criar o primeiro cofre. Mais ninguém na sua rede pode apropriar-se de uma instância nova.
- O servidor guarda as últimas 50 versões do cofre. Mudar a frase-passe apaga-as, por isso uma frase antiga que tenha vazado já não abre nada. O `secure_delete` do SQLite sobrescreve as páginas apagadas.
- A página bloqueia-se após 2 minutos sem atividade.

## Verifique você mesmo

No contentor:

```bash
nft list chain inet totp_saver output     # o contador "refused output" tem de ficar em 0
ss -tnp                                   # só ligações vindas do proxy reverso
strings /var/lib/totp-saver/vault.db | grep '^v1'   # só linhas cifradas
```

A firewall deixa sair o utilizador `_apt`, para as atualizações do Debian, e bloqueia o resto, root e `totp-saver` incluídos. Os comandos de rede que você próprio executar no contentor aparecem nesse contador.

Para recompilar a release e comparar, no Debian 13 com `rustc cargo libsqlite3-dev`:

```bash
bash scripts/build-release.sh v1.0.0      # mostra o SHA-256 do arquivo e do binário
```

A compilação é reprodutível. Deve obter os hashes de `SHA256SUMS` da release no GitHub.

Para correr os testes, no Debian 13 com também `nodejs curl sqlite3 strace`:

```bash
cargo test --offline                      # testes unitários em Rust
node tests/core.test.js                   # vetores RFC 4226/6238, exportação Google, cifra, traduções
bash tests/server.sh target/release/totp-saver   # 36 verificações HTTP sob strace, 0 connect()
```

## Limites

- Pode auditar este projeto. O Debian, o compilador de Rust e o seu navegador são outra conversa.
- O seu navegador faz as suas próprias chamadas de rede (sincronização, navegação segura). A página não pode.
- Um atacante que controle o contentor em execução poderia alterar a página e apanhar a sua frase-passe na próxima vez que a abrir. A firewall e a regra "só o proxy reverso" dificultam isso. A cifra em repouso protege um disco ou uma cópia roubados, não um servidor ativo nas mãos de outra pessoa.
- Se perder a frase-passe, perde o cofre. Guarde outra cópia: uma exportação em claro, impressa e fechada à chave, serve.
- O community-scripts.org só inclui projetos com mais de 6 meses e mais de 1.000 estrelas no GitHub, por isso o TOTP Saver não faz parte. O instalador funciona da mesma forma: um comando no host, um LXC sem privilégios.

## Ficheiros

```
src/main.rs           rotas HTTP, código de configuração, limite de tentativas, limite de ligações
src/http.rs           analisador HTTP/1.1 mínimo e cabeçalhos de segurança
src/db.rs             SQLite através de 12 funções da libsqlite3
static/core.js        base32, leitor da exportação Google, TOTP/HOTP, cifra (sem DOM, sem rede)
static/app.js         interface (só textContent, nunca innerHTML)
static/i18n.js        traduções
static/icon.svg       logótipo
packaging/            serviço systemd, modelo nftables
ct/totp-saver.sh      instalador e atualizador para Proxmox VE
scripts/build-release.sh   compilação reprodutível da release
tests/                testes Node e shell
docs/                 este README em mais 8 idiomas
```

## Licença

MIT
