<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">把你的双重验证码备份在自己的网络里。<br>在浏览器中加密，从不联网。</p>

<p align="center">
<a href="https://github.com/TukaLeHibou/totp-saver/releases/latest"><img src="https://img.shields.io/github/v/release/TukaLeHibou/totp-saver?color=black" alt="release"></a>
<a href="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml"><img src="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT"></a>
</p>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <b>中文</b> · <a href="README.ja.md">日本語</a>
</p>

| | |
|---|---|
| 🔒 **浏览器内加密** | AES-256-GCM，密钥由 PBKDF2-SHA256（60 万次）派生。服务器只保存一行密文。 |
| 🚫 **从不联网** | 没有外发代码，CSP `connect-src 'self'`，防火墙会拦截并计数任何外发流量。 |
| 🔍 **可审计** | 约 700 行 Rust，约 1,400 行 JS/HTML/CSS，零 crate，可复现构建。 |
| 🪶 **轻量** | 1 vCPU，512 MB 内存。服务约占 4 MB。 |
| 🌍 **9 种语言** | EN、FR、ES、PT、IT、DE、RU、ZH、JA。 |

> 请保留你的验证器应用。TOTP Saver 只是备份。

## 在 Proxmox VE 上安装

在主机上以 root 运行：

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

脚本会创建一个无特权的 Debian 13 LXC，校验发布包的 SHA-256，并显示初始化码。然后：

1. 将反向代理通过 **HTTPS** 指向 `http://<容器 IP>:8080`（浏览器在纯 HTTP 下会禁用 WebCrypto）；
2. 打开页面，输入初始化码，设置密码短语；
3. 导入账户。

更新：`bash totp-saver.sh update <CTID>`

## 从 Google Authenticator 导入

菜单 > 转移账号 > 导出。每个二维码最多包含 10 个账户。把二维码的文本（`otpauth-migration://...`）复制到“导入”，或在能识别二维码的浏览器（Android/macOS 上的 Chrome、Edge）中载入截图。完成后删除截图。

## 安全

- 密码短语从不离开浏览器。服务器只看到由它派生的令牌。
- 没有令牌就拿不到保险库：每 5 分钟最多失败 5 次，之后锁定。
- 一次性初始化码保护第一个保险库的创建。
- 修改密码短语会清除 50 个旧版本。
- 页面闲置 2 分钟后自动锁定。

## 自己验证

```bash
nft list chain inet totp_saver output         # 在容器中："refused output" 保持为 0
bash scripts/build-release.sh v1.0.1          # 与 GitHub 发布包的 SHA-256 相同
bash tests/server.sh target/release/totp-saver   # strace 下 36 项检查，0 次 connect()
```

## 局限

- 控制了运行中容器的人可以修改页面。加密保护的是被盗的磁盘或备份。
- 丢了密码短语，就丢了保险库。请把打印出的导出内容存放在安全的地方。
- 未收录于 community-scripts.org，那里要求项目满 6 个月且有 1,000 颗星。安装方式相同。

MIT
