<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <b>中文</b> · <a href="README.ja.md">日本語</a>
</p>

TOTP Saver 在你自己的网络里保存一份双重验证码的副本。导入 Google Authenticator 的导出数据或 `otpauth://` 链接后，你就能在电脑或手机的浏览器里看到同样的 6 位验证码。

浏览器先用你的密码短语加密保险库，再发送出去。服务器只保存一行密文，别的什么都没有。

- 约 700 行 Rust 代码，1,400 行 JavaScript、HTML 和 CSS。一小时就能读完。
- 不依赖任何 crate：只用 Rust 标准库和 Debian 的 `libsqlite3`。`cargo tree` 只列出项目本身。
- 服务器里没有任何发起连接的代码。页面只能访问自己的服务器（CSP `connect-src 'self'`）。在容器里，nftables 会丢弃并计数任何试图外发的数据包。
- AES-256-GCM，密钥由浏览器用 PBKDF2-SHA256（600,000 次迭代）从你的密码短语派生。被盗的磁盘或备份里只有一行密文，连账户名都看不到。
- 1 个 vCPU 和 512 MB 内存就够了。服务本身约占 4 MB。
- 9 种语言：英语、法语、西班牙语、葡萄牙语、意大利语、德语、俄语、中文、日语。页面跟随浏览器语言。

> 请继续在手机上保留你的验证器应用。TOTP Saver 是备份，也是查看验证码的第二个地方。

## 在 Proxmox VE 上安装

在 Proxmox 主机上以 root 运行：

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

请先阅读 [ct/totp-saver.sh](../ct/totp-saver.sh)，它很短，而且有注释。脚本会：

1. 询问容器 ID、固定 IP、反向代理的 IP，以及（如需 SSH）管理员 IP；
2. 在主机上下载发布包并校验 SHA-256；
3. 创建一个无特权的 Debian 13 容器（1 vCPU、512 MB、2 GB），安装 `libsqlite3-0`、`nftables` 和 `unattended-upgrades`；
4. 安装程序、systemd 服务和防火墙，然后显示一个初始化码。

把反向代理（HAProxy、Nginx、Caddy、Traefik 等）指向 `http://<容器 IP>:8080`，并通过 HTTPS 提供访问。即使在局域网里，浏览器也会在纯 HTTP 下禁用 WebCrypto。打开 HTTPS 地址，输入初始化码，设置一个由 5 到 6 个随机单词组成的密码短语，然后导入账户。

更新：`bash totp-saver.sh update <CTID>`。由主机下载并校验新版本，容器依然不向外发送任何数据。

如需无人值守安装，可以用环境变量提供答案。脚本开头列出了这些变量。

## 从 Google Authenticator 导入

在 Google Authenticator 中打开菜单，选择“转移账号” > “导出账号”。应用每 10 个账户显示一个二维码。

- 用能显示文本的扫码工具扫描二维码（`otpauth-migration://offline?data=...`），把文本粘贴到“导入”中，每行一个链接。
- Android 和 macOS 上的 Chrome 以及 Edge 也能从图片读取二维码：“导入” > “图片”。页面在本地解码，不上传任何内容。

这个二维码以明文包含你所有的密钥。完成后请删除截图或照片，清空回收站，并在操作期间暂停照片自动备份。

## 工作原理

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

- 密钥和令牌分别来自 PBKDF2 输出的两半。知道令牌也推不出密钥。
- 服务器只把加密保险库发给出示令牌的客户端。没有你的密码短语，攻击者只能在线猜测，每 5 分钟 5 次。
- 只有持有一次性初始化码的人才能创建第一个保险库。你网络里的其他人无法抢占新实例。
- 服务器保留保险库的最近 50 个版本。修改密码短语会删除它们，所以泄露的旧密码短语再也打不开任何东西。SQLite 的 `secure_delete` 会覆盖已删除的页面。
- 页面在 2 分钟无操作后自动锁定。

## 自己验证

在容器中：

```bash
nft list chain inet totp_saver output     # "refused output" 计数器必须保持为 0
ss -tnp                                   # 只有来自反向代理的连接
strings /var/lib/totp-saver/vault.db | grep '^v1'   # 只有密文行
```

防火墙只放行 `_apt` 用户（用于 Debian 更新），其余全部丢弃，包括 root 和 `totp-saver`。你自己在容器里运行的网络命令也会计入这个计数器。

要重新构建发布包并比对，在装有 `rustc cargo libsqlite3-dev` 的 Debian 13 中运行：

```bash
bash scripts/build-release.sh v1.0.0      # 输出发布包和程序的 SHA-256
```

构建是可复现的。你应该得到与 GitHub 发布页 `SHA256SUMS` 相同的哈希。

运行测试，在 Debian 13 中另外安装 `nodejs curl sqlite3 strace`：

```bash
cargo test --offline                      # Rust 单元测试
node tests/core.test.js                   # RFC 4226/6238 向量、Google 导出、加密、翻译
bash tests/server.sh target/release/totp-saver   # 在 strace 下进行 36 项 HTTP 检查，0 次 connect()
```

## 局限

- 你可以审计这个项目，但审计不了 Debian、Rust 编译器和你的浏览器。
- 浏览器会自行发起网络请求（同步、安全浏览）。页面本身做不到。
- 控制了运行中容器的攻击者可以修改页面，在你下次打开时截获密码短语。防火墙和“仅反向代理”规则让这件事变得困难。静态加密保护的是被盗的磁盘或备份，而不是落入他人之手的运行中服务器。
- 丢了密码短语，保险库也就丢了。请另外保留一份备份：打印出来锁好的明文导出就可以。
- community-scripts.org 只收录创建超过 6 个月、GitHub 星标超过 1,000 的项目，所以 TOTP Saver 不在其中。安装方式相同：在主机上运行一条命令，得到一个无特权 LXC。

## 文件

```
src/main.rs           HTTP 路由、初始化码、尝试次数限制、连接数限制
src/http.rs           最小 HTTP/1.1 解析器和安全响应头
src/db.rs             通过 12 个 libsqlite3 函数使用 SQLite
static/core.js        base32、Google 导出解析、TOTP/HOTP、加密（无 DOM、无网络）
static/app.js         界面（只用 textContent，从不用 innerHTML）
static/i18n.js        翻译
static/icon.svg       图标
packaging/            systemd 服务、nftables 模板
ct/totp-saver.sh      Proxmox VE 安装和更新脚本
scripts/build-release.sh   可复现的发布构建
tests/                Node 和 shell 测试
docs/                 本 README 的另外 8 种语言版本
```

## 许可证

MIT
