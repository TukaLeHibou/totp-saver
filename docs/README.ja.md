<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">2FA コードを自分のネットワークにバックアップ。<br>ブラウザで暗号化、インターネットには出ません。</p>

<p align="center">
<a href="https://github.com/TukaLeHibou/totp-saver/releases/latest"><img src="https://img.shields.io/github/v/release/TukaLeHibou/totp-saver?color=black" alt="release"></a>
<a href="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml"><img src="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT"></a>
</p>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <b>日本語</b>
</p>

| | |
|---|---|
| 🔒 **ブラウザで暗号化** | AES-256-GCM、鍵は PBKDF2-SHA256 (60 万回) で導出。サーバーには暗号化された 1 行だけ。 |
| 🚫 **オフライン** | 外部への通信コードなし、CSP `connect-src 'self'`、外向きの通信はファイアウォールが破棄してカウント。 |
| 🔍 **監査できる** | Rust 約 700 行、JS/HTML/CSS 約 1,400 行、crate ゼロ、再現可能なビルド。 |
| 🪶 **軽量** | 1 vCPU、メモリ 512 MB。サービスの使用量は約 4 MB。 |
| 🌍 **9 言語** | EN、FR、ES、PT、IT、DE、RU、ZH、JA。 |

> 認証アプリは残しておいてください。TOTP Saver はバックアップです。

## Proxmox VE へのインストール

ホスト上で root として:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

スクリプトは非特権の Debian 13 LXC を作成し、リリースの SHA-256 を検証して、セットアップコードを表示します。その後:

1. リバースプロキシを **HTTPS** で `http://<コンテナの IP>:8080` に向ける (素の HTTP ではブラウザが WebCrypto を無効にします);
2. ページを開き、セットアップコードを入力してパスフレーズを決める;
3. アカウントを取り込む。

更新:`bash totp-saver.sh update <CTID>`

## Google Authenticator からの取り込み

メニュー >「アカウントを移行」>「エクスポート」。QR コード 1 つに最大 10 アカウントが入ります。QR のテキスト (`otpauth-migration://...`) を「取り込み」に貼るか、QR を読めるブラウザ (Android/macOS の Chrome、Edge) でスクリーンショットを読み込みます。終わったらスクリーンショットを削除してください。

## セキュリティ

- パスフレーズはブラウザから出ません。サーバーが見るのはそこから導出したトークンだけです。
- トークンがなければ保管庫は渡しません。失敗は 5 分間に 5 回まで、その後はロック。
- 最初の保管庫の作成は、使い捨てのセットアップコードで守られています。
- パスフレーズを変えると、過去 50 版が消去されます。
- 2 分間操作がないとページはロックされます。

## 自分で確かめる

```bash
nft list chain inet totp_saver output         # コンテナ内で "refused output" が 0 のまま
bash scripts/build-release.sh v1.0.1          # GitHub リリースと同じ SHA-256
bash tests/server.sh target/release/totp-saver   # strace 下で 36 項目、connect() は 0 回
```

## 制限

- 稼働中のコンテナを乗っ取られると、ページを書き換えられる恐れがあります。暗号化が守るのは盗まれたディスクやバックアップです。
- パスフレーズを失えば保管庫も失います。印刷したエクスポートを安全な場所に保管してください。
- community-scripts.org には未掲載です (6 か月と 1,000 スターが条件)。インストーラーの仕組みは同じです。

MIT
