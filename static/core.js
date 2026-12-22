// core.js: pure functions, no user interface and no network access.
// Base32/base64, Google Authenticator export parsing, TOTP/HOTP codes,
// vault encryption. Everything goes through the browser's WebCrypto API.
// Errors carry a translation key (err.key) and values (err.vars), see i18n.js.
"use strict";

const Core = (() => {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const KDF_ITER = 600000;                       // PBKDF2-SHA256, OWASP recommendation
  const AAD = enc.encode("totp-saver/v1");       // binds the ciphertext to this app
  const HASHES = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" };

  function fail(key, vars) {
    const e = new Error(key);
    e.key = key;
    e.vars = vars || {};
    return e;
  }

  // ---------- encodings ----------

  function b64encode(bytes) {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }

  function b64decode(str) {
    const s = atob(str);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

  function base32decode(str) {
    const clean = str.toUpperCase().replace(/[\s=-]/g, "");
    if (!clean) throw fail("err.secretEmpty");
    let bits = 0, value = 0;
    const out = [];
    for (const c of clean) {
      const i = B32.indexOf(c);
      if (i < 0) throw fail("err.base32");
      value = ((value << 5) | i) & 0xffff;
      bits += 5;
      if (bits >= 8) {
        out.push((value >>> (bits - 8)) & 0xff);
        bits -= 8;
      }
    }
    return new Uint8Array(out);
  }

  function base32encode(bytes) {
    let bits = 0, value = 0, out = "";
    for (const b of bytes) {
      value = ((value << 8) | b) & 0xffff;
      bits += 8;
      while (bits >= 5) {
        out += B32[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) out += B32[(value << (5 - bits)) & 31];
    return out;
  }

  // ---------- Google Authenticator export (protobuf) ----------
  // Format: otpauth-migration://offline?data=<base64 of a protobuf message>
  // MigrationPayload { repeated OtpParameters otp_parameters = 1; ... }
  // OtpParameters { bytes secret = 1; string name = 2; string issuer = 3;
  //   Algorithm algorithm = 4; DigitCount digits = 5; OtpType type = 6; int64 counter = 7; }

  function readVarint(buf, pos) {
    let result = 0n, shift = 0n;
    for (;;) {
      if (pos >= buf.length) throw fail("err.truncated");
      const b = buf[pos++];
      result |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return [result, pos];
      shift += 7n;
      if (shift > 63n) throw fail("err.invalidExport");
    }
  }

  function readFields(buf) {
    const fields = [];
    let pos = 0;
    while (pos < buf.length) {
      let key, value;
      [key, pos] = readVarint(buf, pos);
      const num = Number(key >> 3n), wire = Number(key & 7n);
      if (wire === 0) {
        [value, pos] = readVarint(buf, pos);
        fields.push({ num, value });
      } else if (wire === 2) {
        let len;
        [len, pos] = readVarint(buf, pos);
        const end = pos + Number(len);
        if (end > buf.length) throw fail("err.truncated");
        fields.push({ num, value: buf.subarray(pos, end) });
        pos = end;
      } else if (wire === 1) {
        pos += 8;
      } else if (wire === 5) {
        pos += 4;
      } else {
        throw fail("err.invalidExport");
      }
    }
    if (pos > buf.length) throw fail("err.truncated");
    return fields;
  }

  function parseMigration(link) {
    const url = new URL(link);
    if (url.protocol !== "otpauth-migration:") throw fail("err.migrationExpected");
    const data = url.searchParams.get("data");
    if (!data) throw fail("err.noData");
    // URLSearchParams turns an unencoded "+" into a space: put it back.
    const bytes = b64decode(data.replace(/ /g, "+").replace(/-/g, "+").replace(/_/g, "/"));
    const algos = { 0: "SHA1", 1: "SHA1", 2: "SHA256", 3: "SHA512", 4: "MD5" };
    const accounts = [];
    for (const f of readFields(bytes)) {
      if (f.num !== 1 || !(f.value instanceof Uint8Array)) continue;
      const p = { secret: null, name: "", issuer: "", algo: 0, digits: 0, type: 0, counter: 0n };
      for (const g of readFields(f.value)) {
        if (g.num === 1 && g.value instanceof Uint8Array) p.secret = g.value;
        else if (g.num === 2 && g.value instanceof Uint8Array) p.name = dec.decode(g.value);
        else if (g.num === 3 && g.value instanceof Uint8Array) p.issuer = dec.decode(g.value);
        else if (g.num === 4) p.algo = Number(g.value);
        else if (g.num === 5) p.digits = Number(g.value);
        else if (g.num === 6) p.type = Number(g.value);
        else if (g.num === 7) p.counter = g.value;
      }
      if (!p.secret || p.secret.length === 0) continue;
      accounts.push(normalize({
        type: p.type === 1 ? "hotp" : "totp",
        issuer: p.issuer,
        name: p.name,
        secret: base32encode(p.secret),
        algo: algos[p.algo] || "SHA1",
        digits: p.digits === 2 ? 8 : 6,
        period: 30,
        counter: Number(p.counter),
      }));
    }
    if (!accounts.length) throw fail("err.noAccounts");
    return accounts;
  }

  // ---------- standard otpauth:// link ----------

  function parseOtpauth(link) {
    const url = new URL(link);
    if (url.protocol !== "otpauth:") throw fail("err.otpauthExpected");
    const p = url.searchParams;
    const label = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    let issuer = p.get("issuer") || "";
    let name = label;
    const colon = label.indexOf(":");
    if (colon >= 0) {
      if (!issuer) issuer = label.slice(0, colon);
      name = label.slice(colon + 1).trim();
    }
    return [normalize({
      type: url.host.toLowerCase(),
      issuer,
      name,
      secret: p.get("secret") || "",
      algo: (p.get("algorithm") || "SHA1").toUpperCase(),
      digits: Number(p.get("digits") || 6),
      period: Number(p.get("period") || 30),
      counter: Number(p.get("counter") || 0),
    })];
  }

  function normalize(a) {
    if (a.type !== "totp" && a.type !== "hotp") throw fail("err.type", { type: a.type });
    const secret = String(a.secret).toUpperCase().replace(/[\s=-]/g, "");
    base32decode(secret); // throws if the secret is invalid
    if (![6, 7, 8].includes(a.digits)) throw fail("err.digits");
    if (!Number.isInteger(a.period) || a.period < 1 || a.period > 300) throw fail("err.period");
    if (!Number.isSafeInteger(a.counter) || a.counter < 0) throw fail("err.counter");
    const issuer = String(a.issuer || "").trim().slice(0, 200);
    let name = String(a.name || "").trim();
    // Google Authenticator often stores "Issuer:account" as the name: keep "account".
    if (issuer && name.startsWith(issuer + ":")) name = name.slice(issuer.length + 1).trim();
    return {
      type: a.type,
      issuer,
      name: name.slice(0, 200),
      secret,
      algo: a.algo,
      digits: a.digits,
      period: a.period,
      counter: a.counter,
    };
  }

  // One link per line, Google Authenticator export or standard otpauth://.
  function parseImport(text) {
    const out = [];
    text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
      try {
        if (line.startsWith("otpauth-migration://")) out.push(...parseMigration(line));
        else if (line.startsWith("otpauth://")) out.push(...parseOtpauth(line));
        else throw fail("err.unrecognized");
      } catch (e) {
        throw fail("err.line", { n: i + 1, inner: e.key || "err.unrecognized", innerVars: e.vars || {} });
      }
    });
    if (!out.length) throw fail("err.nothing");
    return out;
  }

  function toOtpauth(a) {
    const label = encodeURIComponent(a.issuer ? a.issuer + ":" + a.name : a.name);
    const q = new URLSearchParams({ secret: a.secret, algorithm: a.algo, digits: String(a.digits) });
    if (a.issuer) q.set("issuer", a.issuer);
    if (a.type === "totp") q.set("period", String(a.period));
    else q.set("counter", String(a.counter));
    return "otpauth://" + a.type + "/" + label + "?" + q.toString();
  }

  // ---------- codes (RFC 4226 / RFC 6238) ----------

  async function hotp(secret, counter, digits, algo) {
    const hash = HASHES[algo];
    if (!hash) throw fail("err.algo", { algo });
    const key = await crypto.subtle.importKey("raw", base32decode(secret), { name: "HMAC", hash }, false, ["sign"]);
    const msg = new Uint8Array(8);
    let c = BigInt(counter);
    for (let i = 7; i >= 0; i--) {
      msg[i] = Number(c & 0xffn);
      c >>= 8n;
    }
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
    const off = mac[mac.length - 1] & 0x0f;
    const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
    return String(bin % 10 ** digits).padStart(digits, "0");
  }

  function totp(a, nowMs) {
    return hotp(a.secret, Math.floor(nowMs / 1000 / a.period), a.digits, a.algo);
  }

  // ---------- vault encryption ----------
  // PBKDF2 gives 512 bits: 256 for the AES key, 256 for the token sent to the
  // server (proof of passphrase to read or replace the vault). The token does
  // not reveal the AES key: they are two independent PBKDF2 output blocks.

  async function deriveKeys(passphrase, salt, iter) {
    const base = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveBits"]);
    const bits = new Uint8Array(await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, base, 512));
    const aesKey = await crypto.subtle.importKey("raw", bits.slice(0, 32), "AES-GCM", false, ["encrypt", "decrypt"]);
    const token = b64encode(bits.slice(32));
    bits.fill(0);
    return { aesKey, token };
  }

  async function newKeys(passphrase) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return { salt, iter: KDF_ITER, keys: await deriveKeys(passphrase, salt, KDF_ITER) };
  }

  // Public parameters given by /api/status: v1.<iterations>.<salt base64>
  async function keysFromParams(params, passphrase) {
    const parts = params.trim().split(".");
    if (parts.length !== 3 || parts[0] !== "v1") throw fail("err.format");
    const iter = Number(parts[1]);
    if (!Number.isInteger(iter) || iter < 100000) throw fail("err.format");
    const salt = b64decode(parts[2]);
    return { salt, iter, keys: await deriveKeys(passphrase, salt, iter) };
  }

  // Vault stored by the server: one line of text
  // v1.<PBKDF2 iterations>.<salt base64>.<iv base64>.<encrypted accounts base64>

  async function seal(k, accounts) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD },
      k.keys.aesKey, enc.encode(JSON.stringify({ accounts })));
    return ["v1", k.iter, b64encode(k.salt), b64encode(iv), b64encode(new Uint8Array(ct))].join(".");
  }

  async function unseal(vault, k) {
    const parts = vault.trim().split(".");
    if (parts.length !== 5 || parts[0] !== "v1") throw fail("err.format");
    let plain;
    try {
      plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64decode(parts[3]), additionalData: AAD },
        k.keys.aesKey, b64decode(parts[4]));
    } catch {
      throw fail("msg.badPass");
    }
    return JSON.parse(dec.decode(plain)).accounts;
  }

  return {
    base32decode, base32encode, parseMigration, parseOtpauth, parseImport, toOtpauth,
    hotp, totp, deriveKeys, newKeys, keysFromParams, seal, unseal,
  };
})();

if (typeof module !== "undefined") module.exports = Core; // for the Node tests
