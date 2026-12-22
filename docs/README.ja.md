<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.zh.md">中文</a> · <b>日本語</b>
</p>

TOTP Saver は、二要素認証コードのコピーを自分のネットワーク内に保管します。Google Authenticator のエクスポートや `otpauth://` リンクを取り込めば、PC やスマートフォンのブラウザで同じ 6 桁のコードを確認できます。

ブラウザが保管庫をパスフレーズで暗号化してから送信します。サーバーが保存するのは暗号化された 1 行だけです。

- Rust が約 700 行、JavaScript・HTML・CSS が約 1,400 行。1 時間ですべて読めます。
- crate は使っていません。Rust の標準ライブラリと Debian の `libsqlite3` だけです。`cargo tree` にはプロジェクト自身しか出てきません。
- サーバーには接続を開くコードがありません。ページは自分のサーバーとしか通信できません (CSP `connect-src 'self'`)。コンテナ内では、外へ出ようとするパケットを nftables が破棄してカウントします。
- AES-256-GCM を使い、鍵はブラウザが PBKDF2-SHA256 (600,000 回) でパスフレーズから導出します。ディスクやバックアップを盗まれても、得られるのは暗号化された 1 行で、アカウント名すら分かりません。
- 1 vCPU と 512 MB のメモリで足ります。サービスの使用量は約 4 MB です。
- 9 言語に対応：英語、フランス語、スペイン語、ポルトガル語、イタリア語、ドイツ語、ロシア語、中国語、日本語。ブラウザの言語に合わせて表示します。

> 認証アプリはスマートフォンに残しておいてください。TOTP Saver はバックアップであり、コードを確認できる 2 つ目の場所です。

## Proxmox VE へのインストール

Proxmox ホスト上で root として実行します：

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

先に [ct/totp-saver.sh](../ct/totp-saver.sh) を読んでください。短く、コメント付きです。スクリプトは次のことを行います：

1. コンテナ ID、固定 IP、リバースプロキシの IP、SSH を使う場合は管理用 IP を尋ねる;
2. ホスト上でリリースのアーカイブをダウンロードし、SHA-256 を検証する;
3. 非特権の Debian 13 コンテナ (1 vCPU、512 MB、2 GB) を作成し、`libsqlite3-0`、`nftables`、`unattended-upgrades` を入れる;
4. バイナリ、systemd サービス、ファイアウォールを入れ、セットアップコードを表示する。

リバースプロキシ (HAProxy、Nginx、Caddy、Traefik など) を `http://<コンテナの IP>:8080` に向け、HTTPS で公開してください。LAN 内でも、ブラウザは素の HTTP では WebCrypto を無効にします。HTTPS のアドレスを開き、セットアップコードを入力し、ランダムな 5〜6 語のパスフレーズを決めて、アカウントを取り込みます。

更新：`bash totp-saver.sh update <CTID>`。新しいリリースはホストがダウンロードして検証します。コンテナは引き続き外へ何も送りません。

無人インストールでは、回答を環境変数で渡します。一覧はスクリプトの先頭にあります。

## Google Authenticator からの取り込み

Google Authenticator でメニューを開き、「アカウントを移行」>「アカウントをエクスポート」を選びます。アプリは 10 アカウントごとに 1 つの QR コードを表示します。

- テキストを表示できるリーダーで QR コードを読み取り (`otpauth-migration://offline?data=...`)、そのテキストを「取り込み」に 1 行 1 リンクで貼り付けます。
- Android と macOS の Chrome、および Edge なら、画像から QR コードを読めます：「取り込み」>「画像」。ページはローカルでデコードし、何もアップロードしません。

この QR コードにはすべての秘密が平文で入っています。終わったらスクリーンショットや写真を削除してごみ箱を空にし、作業中は写真の自動バックアップを止めてください。

## 仕組み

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

- 鍵とトークンは PBKDF2 出力の別々の半分から取ります。トークンを知っても鍵は分かりません。
- サーバーは、トークンを示したクライアントにだけ暗号化された保管庫を返します。パスフレーズを知らない攻撃者はオンラインで推測するしかなく、5 分間に 5 回までです。
- 最初の保管庫を作れるのは、使い捨てのセットアップコードを持つ人だけです。ネットワーク上の他人が新しいインスタンスを乗っ取ることはできません。
- サーバーは保管庫の直近 50 版を保持します。パスフレーズを変えると削除されるので、漏れた古いパスフレーズでは何も開けません。SQLite の `secure_delete` が削除済みページを上書きします。
- 2 分間操作がないとページはロックされます。

## 自分で確かめる

コンテナ内で：

```bash
nft list chain inet totp_saver output     # "refused output" カウンターは 0 のままのはず
ss -tnp                                   # リバースプロキシからの接続だけ
strings /var/lib/totp-saver/vault.db | grep '^v1'   # 暗号化された行だけ
```

ファイアウォールが外へ出すのは Debian の更新用の `_apt` ユーザーだけで、root や `totp-saver` を含むそれ以外はすべて破棄します。コンテナ内で自分が実行したネットワークコマンドも、このカウンターに表れます。

リリースを再ビルドして比較するには、`rustc cargo libsqlite3-dev` を入れた Debian 13 で：

```bash
bash scripts/build-release.sh v1.0.0      # アーカイブとバイナリの SHA-256 を表示
```

ビルドは再現可能です。GitHub リリースの `SHA256SUMS` と同じハッシュになるはずです。

テストを実行するには、Debian 13 にさらに `nodejs curl sqlite3 strace` を入れて：

```bash
cargo test --offline                      # Rust の単体テスト
node tests/core.test.js                   # RFC 4226/6238 のテストベクター、Google エクスポート、暗号化、翻訳
bash tests/server.sh target/release/totp-saver   # strace 下で 36 項目の HTTP チェック、connect() は 0 回
```

## 制限

- このプロジェクトは監査できます。Debian、Rust コンパイラ、ブラウザはまた別の話です。
- ブラウザは独自に通信します (同期、セーフブラウジング)。ページにはそれができません。
- 稼働中のコンテナを乗っ取った攻撃者は、ページを書き換えて次に開いたときにパスフレーズを盗めます。ファイアウォールと「リバースプロキシのみ」のルールがそれを難しくしています。保存時の暗号化が守るのは盗まれたディスクやバックアップで、他人の手に落ちた稼働中のサーバーではありません。
- パスフレーズを失えば保管庫も失います。別のバックアップを用意してください。平文のエクスポートを印刷して鍵のかかる場所にしまうのも一つの方法です。
- community-scripts.org は公開から 6 か月以上かつ GitHub スター 1,000 以上のプロジェクトしか載せないため、TOTP Saver は含まれていません。インストーラーの仕組みは同じで、ホストでコマンド 1 つ、非特権 LXC 1 つです。

## ファイル

```
src/main.rs           HTTP ルート、セットアップコード、試行回数制限、接続数制限
src/http.rs           最小限の HTTP/1.1 パーサーとセキュリティヘッダー
src/db.rs             libsqlite3 の 12 関数による SQLite
static/core.js        base32、Google エクスポートの解析、TOTP/HOTP、暗号化 (DOM なし、ネットワークなし)
static/app.js         画面 (textContent のみ、innerHTML は不使用)
static/i18n.js        翻訳
static/icon.svg       ロゴ
packaging/            systemd サービス、nftables テンプレート
ct/totp-saver.sh      Proxmox VE 用インストーラー兼アップデーター
scripts/build-release.sh   再現可能なリリースビルド
tests/                Node とシェルのテスト
docs/                 この README の他の 8 言語版
```

## ライセンス

MIT
