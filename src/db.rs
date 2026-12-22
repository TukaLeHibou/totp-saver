//! SQLite access through direct calls to the system libsqlite3 (Debian package).
//! Only the 12 functions declared below are used.
//!
//! The server only stores data that the browser has already encrypted.

use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::ptr;

#[repr(C)]
struct Sqlite3 {
    _private: [u8; 0],
}

#[repr(C)]
struct Stmt {
    _private: [u8; 0],
}

const SQLITE_OK: c_int = 0;
const SQLITE_ROW: c_int = 100;
const SQLITE_DONE: c_int = 101;
const SQLITE_OPEN_READWRITE: c_int = 0x0000_0002;
const SQLITE_OPEN_CREATE: c_int = 0x0000_0004;
// SQLITE_TRANSIENT is -1: SQLite copies the bound value, no lifetime to manage.
const SQLITE_TRANSIENT: *const c_void = usize::MAX as *const c_void;

#[link(name = "sqlite3")]
extern "C" {
    fn sqlite3_open_v2(name: *const c_char, db: *mut *mut Sqlite3, flags: c_int, vfs: *const c_char) -> c_int;
    fn sqlite3_close(db: *mut Sqlite3) -> c_int;
    fn sqlite3_errmsg(db: *mut Sqlite3) -> *const c_char;
    fn sqlite3_busy_timeout(db: *mut Sqlite3, ms: c_int) -> c_int;
    fn sqlite3_exec(db: *mut Sqlite3, sql: *const c_char, cb: *const c_void, arg: *mut c_void, err: *mut *mut c_char) -> c_int;
    fn sqlite3_prepare_v2(db: *mut Sqlite3, sql: *const c_char, len: c_int, stmt: *mut *mut Stmt, tail: *mut *const c_char) -> c_int;
    fn sqlite3_bind_text(stmt: *mut Stmt, idx: c_int, text: *const c_char, len: c_int, destructor: *const c_void) -> c_int;
    fn sqlite3_bind_int64(stmt: *mut Stmt, idx: c_int, value: i64) -> c_int;
    fn sqlite3_step(stmt: *mut Stmt) -> c_int;
    fn sqlite3_column_text(stmt: *mut Stmt, col: c_int) -> *const u8;
    fn sqlite3_column_bytes(stmt: *mut Stmt, col: c_int) -> c_int;
    fn sqlite3_finalize(stmt: *mut Stmt) -> c_int;
}

const SCHEMA: &str = "
PRAGMA secure_delete = ON;
CREATE TABLE IF NOT EXISTS vault (
    id      INTEGER PRIMARY KEY CHECK (id = 1),
    data    TEXT NOT NULL,
    token   TEXT NOT NULL,
    updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS history (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    data  TEXT NOT NULL,
    saved INTEGER NOT NULL
);
";

pub struct Db {
    raw: *mut Sqlite3,
}

// The connection is only used behind a Mutex (one thread at a time),
// and Debian's libsqlite3 is built thread-safe.
unsafe impl Send for Db {}

pub enum Get {
    Vault(String),
    Forbidden,
    Empty,
}

pub enum Put {
    Saved,
    Forbidden,
}

impl Db {
    pub fn open(path: &str) -> Result<Db, String> {
        let name = CString::new(path).map_err(|_| "invalid path".to_string())?;
        let mut raw = ptr::null_mut();
        let rc = unsafe { sqlite3_open_v2(name.as_ptr(), &mut raw, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, ptr::null()) };
        let db = Db { raw };
        if rc != SQLITE_OK {
            return Err(db.error());
        }
        unsafe { sqlite3_busy_timeout(db.raw, 5000) };
        db.exec(SCHEMA)?;
        Ok(db)
    }

    fn error(&self) -> String {
        if self.raw.is_null() {
            return "out of memory".into();
        }
        unsafe { CStr::from_ptr(sqlite3_errmsg(self.raw)) }.to_string_lossy().into_owned()
    }

    fn exec(&self, sql: &str) -> Result<(), String> {
        let sql = CString::new(sql).map_err(|_| "invalid query".to_string())?;
        let rc = unsafe { sqlite3_exec(self.raw, sql.as_ptr(), ptr::null(), ptr::null_mut(), ptr::null_mut()) };
        if rc == SQLITE_OK { Ok(()) } else { Err(self.error()) }
    }

    fn prepare(&self, sql: &str) -> Result<Statement<'_>, String> {
        let text = CString::new(sql).map_err(|_| "invalid query".to_string())?;
        let mut raw = ptr::null_mut();
        let rc = unsafe { sqlite3_prepare_v2(self.raw, text.as_ptr(), -1, &mut raw, ptr::null_mut()) };
        if rc != SQLITE_OK {
            unsafe { sqlite3_finalize(raw) };
            return Err(self.error());
        }
        Ok(Statement { raw, db: self })
    }

    fn current(&self) -> Result<Option<(String, String)>, String> {
        let mut st = self.prepare("SELECT data, token FROM vault WHERE id = 1")?;
        if st.step()? { Ok(Some((st.text(0), st.text(1)))) } else { Ok(None) }
    }

    /// The encrypted vault, if it exists (internal use: public parameters, startup).
    pub fn get(&self) -> Result<Option<String>, String> {
        Ok(self.current()?.map(|(data, _)| data))
    }

    /// The encrypted vault, only if the token matches.
    pub fn get_if_token(&self, token: &str) -> Result<Get, String> {
        match self.current()? {
            None => Ok(Get::Empty),
            Some((data, stored)) if crate::same(stored.as_bytes(), token.as_bytes()) => Ok(Get::Vault(data)),
            Some(_) => Ok(Get::Forbidden),
        }
    }

    /// Saves a new vault. `creating`: the setup code was checked and no vault may exist yet.
    /// Otherwise the token must match; the old vault goes to the history.
    /// A new token (passphrase change) purges the history, encrypted with the old passphrase.
    pub fn put(&self, data: &str, current: &str, new: &str, keep: i64, creating: bool) -> Result<Put, String> {
        self.exec("BEGIN IMMEDIATE")?;
        let result = self.put_inner(data, current, new, keep, creating);
        let end = match result {
            Ok(Put::Saved) => self.exec("COMMIT"),
            _ => self.exec("ROLLBACK"),
        };
        end?;
        result
    }

    fn put_inner(&self, data: &str, current: &str, new: &str, keep: i64, creating: bool) -> Result<Put, String> {
        match (self.current()?, creating) {
            (None, true) => {}
            (Some((old, token)), false) => {
                if !crate::same(token.as_bytes(), current.as_bytes()) {
                    return Ok(Put::Forbidden);
                }
                if crate::same(current.as_bytes(), new.as_bytes()) {
                    let mut st = self.prepare("INSERT INTO history (data, saved) VALUES (?1, strftime('%s', 'now'))")?;
                    st.bind_text(1, &old)?;
                    st.step()?;
                    let mut st = self.prepare("DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY id DESC LIMIT ?1)")?;
                    st.bind_int(1, keep)?;
                    st.step()?;
                } else {
                    self.exec("DELETE FROM history")?;
                }
            }
            _ => return Ok(Put::Forbidden),
        }
        let mut st = self.prepare(
            "INSERT INTO vault (id, data, token, updated) VALUES (1, ?1, ?2, strftime('%s', 'now'))
             ON CONFLICT (id) DO UPDATE SET data = excluded.data, token = excluded.token, updated = excluded.updated",
        )?;
        st.bind_text(1, data)?;
        st.bind_text(2, new)?;
        st.step()?;
        Ok(Put::Saved)
    }
}

impl Drop for Db {
    fn drop(&mut self) {
        unsafe { sqlite3_close(self.raw) };
    }
}

struct Statement<'a> {
    raw: *mut Stmt,
    db: &'a Db,
}

impl Statement<'_> {
    fn bind_text(&mut self, idx: c_int, value: &str) -> Result<(), String> {
        let len = c_int::try_from(value.len()).map_err(|_| "value too long".to_string())?;
        let rc = unsafe { sqlite3_bind_text(self.raw, idx, value.as_ptr().cast(), len, SQLITE_TRANSIENT) };
        if rc == SQLITE_OK { Ok(()) } else { Err(self.db.error()) }
    }

    fn bind_int(&mut self, idx: c_int, value: i64) -> Result<(), String> {
        let rc = unsafe { sqlite3_bind_int64(self.raw, idx, value) };
        if rc == SQLITE_OK { Ok(()) } else { Err(self.db.error()) }
    }

    /// true if a row is available, false when the query is done.
    fn step(&mut self) -> Result<bool, String> {
        match unsafe { sqlite3_step(self.raw) } {
            SQLITE_ROW => Ok(true),
            SQLITE_DONE => Ok(false),
            _ => Err(self.db.error()),
        }
    }

    fn text(&self, col: c_int) -> String {
        unsafe {
            let p = sqlite3_column_text(self.raw, col);
            let n = sqlite3_column_bytes(self.raw, col);
            if p.is_null() || n <= 0 {
                return String::new();
            }
            String::from_utf8_lossy(std::slice::from_raw_parts(p, n as usize)).into_owned()
        }
    }
}

impl Drop for Statement<'_> {
    fn drop(&mut self) {
        unsafe { sqlite3_finalize(self.raw) };
    }
}
