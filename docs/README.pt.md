<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">Os seus códigos 2FA, guardados na sua própria rede.<br>Cifrados no navegador. Nunca online.</p>

<p align="center">
<a href="https://github.com/TukaLeHibou/totp-saver/releases/latest"><img src="https://img.shields.io/github/v/release/TukaLeHibou/totp-saver?color=black" alt="release"></a>
<a href="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml"><img src="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT"></a>
</p>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <b>Português</b> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

| | |
|---|---|
| 🔒 **Cifrado no navegador** | AES-256-GCM, chave derivada com PBKDF2-SHA256 (600k). O servidor guarda uma linha cifrada. |
| 🚫 **Nunca online** | Nenhum código de saída, CSP `connect-src 'self'` e uma firewall que bloqueia e conta qualquer saída. |
| 🔍 **Auditável** | ~700 linhas de Rust, ~1.400 de JS/HTML/CSS, zero crates, compilação reprodutível. |
| 🪶 **Leve** | 1 vCPU, 512 MB de RAM. O serviço usa ~4 MB. |
| 🌍 **9 idiomas** | EN, FR, ES, PT, IT, DE, RU, ZH, JA. |

> Mantenha a sua app de autenticação. O TOTP Saver é uma cópia de segurança.

## Instalação no Proxmox VE

No host, como root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

O script cria um LXC Debian 13 sem privilégios, verifica o SHA-256 da release e mostra um código de configuração. Depois:

1. aponte o seu proxy reverso para `http://<IP do contentor>:8080` em **HTTPS** (os navegadores bloqueiam o WebCrypto em HTTP simples);
2. abra a página, introduza o código de configuração e escolha uma frase-passe;
3. importe as suas contas.

Atualizar: `bash totp-saver.sh update <CTID>`

## Importar do Google Authenticator

Menu > Transferir contas > Exportar. Cada código QR contém até 10 contas. Copie o texto (`otpauth-migration://...`) para Importar, ou carregue uma captura onde o navegador saiba ler códigos QR (Chrome no Android/macOS, Edge). Apague as capturas depois.

## Segurança

- A frase-passe nunca sai do navegador. O servidor só vê um token derivado dela.
- Sem o token, não há cofre: 5 tentativas falhadas por 5 minutos e depois bloqueio.
- Um código de configuração de uso único protege a criação do primeiro cofre.
- Mudar a frase-passe apaga as 50 versões antigas.
- A página bloqueia após 2 minutos sem atividade.

## Verifique você mesmo

```bash
nft list chain inet totp_saver output         # no contentor: "refused output" fica em 0
bash scripts/build-release.sh v1.0.1          # mesmo SHA-256 que a release no GitHub
bash tests/server.sh target/release/totp-saver   # 36 verificações sob strace, 0 connect()
```

## Limites

- Quem tomar o controlo do contentor em execução pode alterar a página. A cifra protege um disco ou uma cópia roubados.
- Perdeu a frase-passe, perdeu o cofre. Guarde uma exportação impressa em lugar seguro.
- Fora do community-scripts.org, que exige 6 meses e 1.000 estrelas. O instalador funciona da mesma forma.

MIT
