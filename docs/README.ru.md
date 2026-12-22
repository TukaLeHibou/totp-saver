<p align="center"><img src="../static/icon.svg" alt="" width="96" height="96"></p>

<h1 align="center">TOTP Saver</h1>

<p align="center">Ваши коды 2FA, сохранённые в вашей собственной сети.<br>Шифруются в браузере. Никогда не выходят в интернет.</p>

<p align="center">
<a href="https://github.com/TukaLeHibou/totp-saver/releases/latest"><img src="https://img.shields.io/github/v/release/TukaLeHibou/totp-saver?color=black" alt="release"></a>
<a href="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml"><img src="https://github.com/TukaLeHibou/totp-saver/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT"></a>
</p>

<p align="center">
<a href="../README.md">English</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt.md">Português</a> · <a href="README.it.md">Italiano</a> · <a href="README.de.md">Deutsch</a> · <b>Русский</b> · <a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a>
</p>

| | |
|---|---|
| 🔒 **Шифрование в браузере** | AES-256-GCM, ключ из PBKDF2-SHA256 (600k). Сервер хранит одну зашифрованную строку. |
| 🚫 **Без интернета** | Нет исходящего кода, CSP `connect-src 'self'` и файрвол, который блокирует и считает любой выход наружу. |
| 🔍 **Проверяемый** | ~700 строк Rust, ~1 400 строк JS/HTML/CSS, ноль crates, воспроизводимая сборка. |
| 🪶 **Лёгкий** | 1 vCPU, 512 МБ ОЗУ. Сервис занимает ~4 МБ. |
| 🌍 **9 языков** | EN, FR, ES, PT, IT, DE, RU, ZH, JA. |

> Оставьте приложение-аутентификатор. TOTP Saver служит резервной копией.

## Установка на Proxmox VE

На хосте, от root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
```

Скрипт создаёт непривилегированный LXC на Debian 13, проверяет SHA-256 релиза и выводит код настройки. Затем:

1. направьте обратный прокси на `http://<IP контейнера>:8080` по **HTTPS** (браузеры блокируют WebCrypto на обычном HTTP);
2. откройте страницу, введите код настройки, задайте парольную фразу;
3. импортируйте учётные записи.

Обновление: `bash totp-saver.sh update <CTID>`

## Импорт из Google Authenticator

Меню > Перенести аккаунты > Экспорт. Каждый QR-код содержит до 10 аккаунтов. Скопируйте его текст (`otpauth-migration://...`) в «Импорт» или загрузите скриншот в браузере, который читает QR-коды (Chrome на Android/macOS, Edge). Потом удалите скриншоты.

## Безопасность

- Парольная фраза не покидает браузер. Сервер видит только производный от неё токен.
- Без токена нет хранилища: 5 неудачных попыток за 5 минут, затем блокировка.
- Одноразовый код настройки защищает создание первого хранилища.
- Смена фразы стирает 50 старых версий.
- Страница блокируется через 2 минуты бездействия.

## Проверьте сами

```bash
nft list chain inet totp_saver output         # в контейнере: "refused output" остаётся 0
bash scripts/build-release.sh v1.0.1          # тот же SHA-256, что у релиза на GitHub
bash tests/server.sh target/release/totp-saver   # 36 проверок под strace, 0 connect()
```

## Ограничения

- Тот, кто захватит работающий контейнер, может изменить страницу. Шифрование защищает украденный диск или бэкап.
- Потеряли фразу, потеряли хранилище. Храните распечатанный экспорт в надёжном месте.
- Проекта нет на community-scripts.org: там требуют 6 месяцев и 1 000 звёзд. Установщик работает так же.

MIT
