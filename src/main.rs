//! totp-saver: serves the web page and stores the encrypted vault in SQLite.
//!
//! - No external crates: Rust standard library + the system libsqlite3.
//! - The server never sees your secrets: the browser encrypts the vault
//!   (AES-256-GCM) before sending it and decrypts it after receiving it.
//! - No outbound connections: the program listens and answers. It never opens
//!   a connection and never resolves a name (the bind address is an IP).

mod db;
mod http;

use std::fs;
use std::io::Read;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use std::{env, process, thread};

// Page files, embedded in the binary at build time.
const INDEX: &[u8] = include_bytes!("../static/index.html");
const I18N_JS: &[u8] = include_bytes!("../static/i18n.js");
const CORE_JS: &[u8] = include_bytes!("../static/core.js");
const APP_JS: &[u8] = include_bytes!("../static/app.js");
const STYLE: &[u8] = include_bytes!("../static/style.css");
const QR_JS: &[u8] = include_bytes!("../static/qr.js");
const ICON: &[u8] = include_bytes!("../static/icon.svg");

const HTML: &str = "text/html; charset=utf-8";
const JS: &str = "text/javascript; charset=utf-8";
const CSS: &str = "text/css; charset=utf-8";
const SVG: &str = "image/svg+xml";
const TEXT: &str = "text/plain; charset=utf-8";

const MAX_BODY: usize = 1_000_000;
const KEEP_HISTORY: i64 = 50;
const MAX_CONNECTIONS: usize = 32;
/// At most MAX_FAILURES wrong tokens or setup codes per FAILURE_WINDOW, for everyone.
const MAX_FAILURES: usize = 5;
const FAILURE_WINDOW: Duration = Duration::from_secs(5 * 60);

type Reply = (u16, &'static str, Vec<u8>);

struct App {
    db: Mutex<db::Db>,
    failures: Mutex<Vec<Instant>>,
    /// One-time code required to create the vault, None once the vault exists.
    setup: Mutex<Option<String>>,
    setup_file: PathBuf,
}

static ACTIVE: AtomicUsize = AtomicUsize::new(0);

/// Decrements the connection counter when the handler ends, whatever happens.
struct Slot;
impl Drop for Slot {
    fn drop(&mut self) {
        ACTIVE.fetch_sub(1, Ordering::SeqCst);
    }
}

fn main() {
    let bind = env::var("TOTP_SAVER_BIND").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let path = env::var("TOTP_SAVER_DB").unwrap_or_else(|_| "/var/lib/totp-saver/vault.db".into());

    let addr: SocketAddr = bind.parse().unwrap_or_else(|_| fail(&format!("TOTP_SAVER_BIND must be IP:port, got {bind}")));
    let db = db::Db::open(&path).unwrap_or_else(|e| fail(&format!("database {path}: {e}")));
    let setup_file = Path::new(&path).with_file_name("setup-code");

    let has_vault = db.get().unwrap_or_else(|e| fail(&format!("database {path}: {e}"))).is_some();
    let setup = if has_vault {
        let _ = fs::remove_file(&setup_file);
        None
    } else {
        let code = fs::read_to_string(&setup_file)
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| valid_setup_code(s))
            .unwrap_or_else(|| {
                let code = new_setup_code().unwrap_or_else(|e| fail(&format!("random generator: {e}")));
                fs::write(&setup_file, format!("{code}\n")).unwrap_or_else(|e| fail(&format!("{}: {e}", setup_file.display())));
                code
            });
        println!("totp-saver: no vault yet, setup code: {code} (also in {})", setup_file.display());
        Some(code)
    };

    let app = Arc::new(App { db: Mutex::new(db), failures: Mutex::new(Vec::new()), setup: Mutex::new(setup), setup_file });
    let listener = TcpListener::bind(addr).unwrap_or_else(|e| fail(&format!("listen on {addr}: {e}")));
    println!("totp-saver: listening on {addr}, database {path}");

    for stream in listener.incoming() {
        let Ok(mut stream) = stream else { continue };
        if ACTIVE.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            ACTIVE.fetch_sub(1, Ordering::SeqCst);
            http::respond(&mut stream, 503, TEXT, b"busy", false);
            continue;
        }
        let app = Arc::clone(&app);
        thread::spawn(move || {
            let _slot = Slot;
            handle(stream, &app);
        });
    }
}

fn fail(msg: &str) -> ! {
    eprintln!("totp-saver: {msg}");
    process::exit(1);
}

fn handle(mut stream: TcpStream, app: &App) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
    let peer = stream.peer_addr().map(|a| a.to_string()).unwrap_or_default();

    match http::read_request(&mut stream, MAX_BODY) {
        Err(code) => {
            println!("{peer} rejected request {code}");
            http::respond(&mut stream, code, TEXT, b"invalid request", false);
        }
        Ok(req) => {
            let (status, ctype, body) = route(&req, app);
            println!("{peer} {} {} {status}", req.method, req.path);
            http::respond(&mut stream, status, ctype, &body, req.method == "HEAD");
        }
    }
}

fn route(req: &http::Request, app: &App) -> Reply {
    let read = req.method == "GET" || req.method == "HEAD";
    match (req.path.as_str(), read) {
        ("/", true) => (200, HTML, INDEX.to_vec()),
        ("/i18n.js", true) => (200, JS, I18N_JS.to_vec()),
        ("/core.js", true) => (200, JS, CORE_JS.to_vec()),
        ("/app.js", true) => (200, JS, APP_JS.to_vec()),
        ("/qr.js", true) => (200, JS, QR_JS.to_vec()),
        ("/style.css", true) => (200, CSS, STYLE.to_vec()),
        ("/icon.svg", true) => (200, SVG, ICON.to_vec()),
        ("/api/status", true) => status(app),
        ("/api/vault", true) => get_vault(req, app),
        ("/api/vault", false) if req.method == "PUT" => put_vault(req, app),
        ("/" | "/i18n.js" | "/core.js" | "/qr.js" | "/app.js" | "/style.css" | "/icon.svg" | "/api/status" | "/api/vault", false) => {
            (405, TEXT, b"method not allowed".to_vec())
        }
        _ => (404, TEXT, b"not found".to_vec()),
    }
}

/// Public: "setup" before the vault exists, then only what the browser needs
/// to derive the keys ("v1.<iterations>.<salt>"), never the encrypted vault.
fn status(app: &App) -> Reply {
    match lock(&app.db).get() {
        Ok(None) => (200, TEXT, b"setup".to_vec()),
        Ok(Some(data)) => {
            let params: Vec<&str> = data.splitn(4, '.').take(3).collect();
            (200, TEXT, params.join(".").into_bytes())
        }
        Err(e) => server_error(&e),
    }
}

/// The encrypted vault is only sent to whoever proves the passphrase (token).
/// Without it, guessing must be done online, and failures are rate limited.
fn get_vault(req: &http::Request, app: &App) -> Reply {
    if limited(app) {
        return (429, TEXT, b"too many attempts".to_vec());
    }
    let token = req.header("x-token").unwrap_or("");
    if !valid_token(token) {
        return (400, TEXT, b"missing token".to_vec());
    }
    match lock(&app.db).get_if_token(token) {
        Ok(db::Get::Vault(data)) => (200, TEXT, data.into_bytes()),
        Ok(db::Get::Forbidden) => {
            record_failure(app);
            (403, TEXT, b"wrong token".to_vec())
        }
        Ok(db::Get::Empty) => (404, TEXT, b"no vault yet".to_vec()),
        Err(e) => server_error(&e),
    }
}

fn put_vault(req: &http::Request, app: &App) -> Reply {
    if limited(app) {
        return (429, TEXT, b"too many attempts".to_vec());
    }
    let Ok(data) = std::str::from_utf8(&req.body) else {
        return (400, TEXT, b"invalid vault".to_vec());
    };
    if !valid_vault(data) {
        return (400, TEXT, b"invalid vault".to_vec());
    }
    // Write token: derived from the passphrase in the browser.
    let current = req.header("x-token").unwrap_or("");
    let new = req.header("x-new-token").filter(|t| !t.is_empty()).unwrap_or(current);
    if !valid_token(current) || !valid_token(new) {
        return (400, TEXT, b"missing token".to_vec());
    }

    // Creating the vault requires the one-time setup code.
    let mut setup = lock(&app.setup);
    if let Some(code) = setup.as_ref() {
        let given = req.header("x-setup-code").unwrap_or("").trim().to_ascii_uppercase();
        if !same(given.as_bytes(), code.as_bytes()) {
            drop(setup);
            record_failure(app);
            return (403, TEXT, b"wrong setup code".to_vec());
        }
    }

    match lock(&app.db).put(data, current, new, KEEP_HISTORY, setup.is_some()) {
        Ok(db::Put::Saved) => {
            if setup.take().is_some() {
                let _ = fs::remove_file(&app.setup_file);
                println!("totp-saver: vault created, setup code removed");
            }
            (204, TEXT, Vec::new())
        }
        Ok(db::Put::Forbidden) => {
            drop(setup);
            record_failure(app);
            (403, TEXT, b"wrong token".to_vec())
        }
        Err(e) => server_error(&e),
    }
}

fn limited(app: &App) -> bool {
    let mut f = lock(&app.failures);
    let now = Instant::now();
    f.retain(|t| now.duration_since(*t) < FAILURE_WINDOW);
    f.len() >= MAX_FAILURES
}

fn record_failure(app: &App) {
    lock(&app.failures).push(Instant::now());
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn server_error(e: &str) -> Reply {
    eprintln!("SQLite error: {e}");
    (500, TEXT, b"server error".to_vec())
}

/// Setup code: 10 characters, without the look-alikes 0/O and 1/I/L.
const SETUP_ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";

fn new_setup_code() -> std::io::Result<String> {
    let mut f = fs::File::open("/dev/urandom")?;
    let mut code = String::new();
    let mut b = [0u8; 1];
    while code.len() < 10 {
        f.read_exact(&mut b)?;
        // 248 = 8 * 31: rejecting higher bytes keeps every character equally likely.
        if b[0] < 248 {
            code.push(SETUP_ALPHABET[usize::from(b[0]) % SETUP_ALPHABET.len()] as char);
        }
    }
    Ok(code)
}

fn valid_setup_code(s: &str) -> bool {
    s.len() == 10 && s.bytes().all(|c| SETUP_ALPHABET.contains(&c))
}

/// The server cannot read the vault: it only checks its shape.
/// Format: v1.<iterations>.<salt base64>.<iv base64>.<ciphertext base64>
fn valid_vault(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() != 5 || parts[0] != "v1" {
        return false;
    }
    let iter_ok = parts[1].parse::<u32>().is_ok_and(|n| (100_000..=10_000_000).contains(&n));
    iter_ok
        && b64_len(parts[2]) == Some(16)
        && b64_len(parts[3]) == Some(12)
        && b64_len(parts[4]).is_some_and(|n| n >= 16)
}

/// Token: 32 bytes, base64.
fn valid_token(s: &str) -> bool {
    b64_len(s) == Some(32)
}

/// Decoded length of a standard base64 string, or None if it is invalid.
fn b64_len(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    if b.is_empty() || b.len() % 4 != 0 {
        return None;
    }
    let pad = b.iter().rev().take_while(|&&c| c == b'=').count();
    if pad > 2 {
        return None;
    }
    let ok = b[..b.len() - pad].iter().all(|c| c.is_ascii_alphanumeric() || *c == b'+' || *c == b'/');
    if ok { Some(b.len() / 4 * 3 - pad) } else { None }
}

/// Constant-time comparison (does not reveal where the values differ).
pub fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64() {
        assert_eq!(b64_len("AAAAAAAAAAAAAAAAAAAAAA=="), Some(16));
        assert_eq!(b64_len("AAAAAAAAAAAAAAAA"), Some(12));
        assert_eq!(b64_len("AAA=A==="), None);
        assert_eq!(b64_len("AA.A"), None);
        assert_eq!(b64_len(""), None);
    }

    #[test]
    fn vault_format() {
        let ok = "v1.600000.AAAAAAAAAAAAAAAAAAAAAA==.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA==";
        assert!(valid_vault(ok));
        assert!(!valid_vault(&ok.replace("v1", "v2")));
        assert!(!valid_vault(&ok.replace("600000", "1000")));
        assert!(!valid_vault("v1.600000.AAAA.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA=="));
        assert!(!valid_vault("{\"v\":1}"));
    }

    #[test]
    fn setup_codes() {
        let c = new_setup_code().unwrap();
        assert!(valid_setup_code(&c));
        assert!(!valid_setup_code("ABCDEFGH10"));
        assert!(!valid_setup_code("ABC"));
    }

    #[test]
    fn constant_time_compare() {
        assert!(same(b"abc", b"abc"));
        assert!(!same(b"abc", b"abd"));
        assert!(!same(b"abc", b"abcd"));
    }
}
