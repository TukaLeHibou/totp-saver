// Browser-side logic tests, run with Node 20+: node tests/core.test.js
// No test framework: plain assertions, so there is nothing to install.
"use strict";

const assert = require("node:assert/strict");
const Core = require("../static/core.js");
const I18N = require("../static/i18n.js");

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log("ok   " + name);
  } catch (e) {
    console.error("FAIL " + name);
    console.error(e);
    process.exit(1);
  }
}

const ascii = (s) => Core.base32encode(new TextEncoder().encode(s));

// Minimal protobuf writer, to build Google Authenticator exports.
function varint(n) {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return out;
}
const field = (num, bytes) => [...varint((num << 3) | 2), ...varint(bytes.length), ...bytes];
const fieldInt = (num, n) => [...varint(num << 3), ...varint(n)];
const utf8 = (s) => [...new TextEncoder().encode(s)];

function migrationLink(entries) {
  const payload = [];
  for (const e of entries) {
    const p = [
      ...field(1, e.secret), ...field(2, utf8(e.name)), ...field(3, utf8(e.issuer)),
      ...fieldInt(4, e.algo), ...fieldInt(5, e.digits), ...fieldInt(6, e.type),
    ];
    if (e.counter) p.push(...fieldInt(7, e.counter));
    payload.push(...field(1, p));
  }
  payload.push(...fieldInt(2, 1)); // version, ignored
  const b64 = Buffer.from(payload).toString("base64");
  return "otpauth-migration://offline?data=" + encodeURIComponent(b64);
}

(async () => {
  await test("RFC 4226 HOTP vectors", async () => {
    const want = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    const secret = ascii("12345678901234567890");
    for (let c = 0; c < want.length; c++) assert.equal(await Core.hotp(secret, c, 6, "SHA1"), want[c]);
  });

  await test("RFC 6238 TOTP vectors (SHA1, SHA256, SHA512)", async () => {
    const seeds = {
      SHA1: ascii("12345678901234567890"),
      SHA256: ascii("12345678901234567890123456789012"),
      SHA512: ascii("1234567890123456789012345678901234567890123456789012345678901234"),
    };
    const vectors = [
      [59, "94287082", "46119246", "90693936"],
      [1111111109, "07081804", "68084774", "25091201"],
      [1111111111, "14050471", "67062674", "99943326"],
      [1234567890, "89005924", "91819424", "93441116"],
      [2000000000, "69279037", "90698825", "38618901"],
      [20000000000, "65353130", "77737706", "47863826"],
    ];
    for (const [time, s1, s256, s512] of vectors) {
      for (const [algo, want] of [["SHA1", s1], ["SHA256", s256], ["SHA512", s512]]) {
        const a = { secret: seeds[algo], period: 30, digits: 8, algo };
        assert.equal(await Core.totp(a, time * 1000), want, algo + " at " + time);
      }
    }
  });

  await test("base32 round trip", () => {
    for (let n = 0; n < 70; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 0xff);
      if (!n) continue;
      assert.deepEqual(Core.base32decode(Core.base32encode(bytes)), bytes);
    }
    assert.throws(() => Core.base32decode("ABC1"), (e) => e.key === "err.base32");
  });

  await test("Google Authenticator export", async () => {
    const link = migrationLink([
      { secret: [72, 101, 108, 108, 111, 33, 0xde, 0xad, 0xbe, 0xef], name: "Example:alice@example.com", issuer: "Example", algo: 1, digits: 1, type: 2 },
      { secret: utf8("12345678901234567890"), name: "bob", issuer: "", algo: 1, digits: 1, type: 1, counter: 5 },
      { secret: utf8("12345678901234567890123456789012"), name: "carol", issuer: "Sha", algo: 2, digits: 2, type: 2 },
    ]);
    const got = Core.parseImport(link);
    assert.equal(got.length, 3);
    assert.deepEqual(got[0], { type: "totp", issuer: "Example", name: "alice@example.com", secret: "JBSWY3DPEHPK3PXP", algo: "SHA1", digits: 6, period: 30, counter: 0 });
    assert.equal(got[1].type, "hotp");
    assert.equal(got[1].counter, 5);
    assert.equal(await Core.hotp(got[1].secret, 5, 6, "SHA1"), "254676");
    assert.equal(got[2].algo, "SHA256");
    assert.equal(got[2].digits, 8);
  });

  await test("otpauth:// links and export round trip", () => {
    const link = "otpauth://totp/ACME%20Co:john@example.com?secret=HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ&issuer=ACME%20Co&algorithm=SHA1&digits=6&period=30";
    const [a] = Core.parseImport(link);
    assert.equal(a.issuer, "ACME Co");
    assert.equal(a.name, "john@example.com");
    assert.deepEqual(Core.parseImport(Core.toOtpauth(a))[0], a);
  });

  await test("invalid imports are rejected with a line number", () => {
    assert.throws(() => Core.parseImport("hello"), (e) => e.key === "err.line" && e.vars.n === 1);
    assert.throws(() => Core.parseImport("otpauth://totp/x?secret=JBSWY3DP\notpauth://totp/y?secret=!!"), (e) => e.key === "err.line" && e.vars.n === 2);
    assert.throws(() => Core.parseImport("otpauth-migration://offline?data=CgM%3D"), (e) => e.key === "err.line");
    assert.throws(() => Core.parseImport("otpauth://totp/x?secret=JBSWY3DP&digits=12"), (e) => e.vars.inner === "err.digits");
  });

  await test("vault encryption round trip", async () => {
    const k = await Core.newKeys("correct horse battery staple");
    const accounts = [{ type: "totp", issuer: "A", name: "b", secret: "JBSWY3DPEHPK3PXP", algo: "SHA1", digits: 6, period: 30, counter: 0 }];
    const vault = await Core.seal(k, accounts);
    assert.match(vault, /^v1\.600000\.[A-Za-z0-9+/]{22}==\.[A-Za-z0-9+/]{16}\.[A-Za-z0-9+/=]+$/);
    assert.ok(!vault.includes("JBSWY3DP"));
    const params = vault.split(".").slice(0, 3).join(".");
    const k2 = await Core.keysFromParams(params, "correct horse battery staple");
    assert.equal(k2.keys.token, k.keys.token);
    assert.deepEqual(await Core.unseal(vault, k2), accounts);
    const bad = await Core.keysFromParams(params, "wrong passphrase!!");
    assert.notEqual(bad.keys.token, k.keys.token);
    await assert.rejects(Core.unseal(vault, bad), (e) => e.key === "msg.badPass");
  });

  await test("every language has every key", () => {
    const T = I18N._table;
    const keys = Object.keys(T.en).sort();
    assert.equal(Object.keys(I18N.names).length, 9);
    for (const lang of Object.keys(I18N.names)) {
      assert.ok(T[lang], "missing language " + lang);
      assert.deepEqual(Object.keys(T[lang]).sort(), keys, "keys differ in " + lang);
      for (const k of keys) {
        const vars = (T.en[k].match(/\{\w+\}/g) || []).sort();
        assert.deepEqual((T[lang][k].match(/\{\w+\}/g) || []).sort(), vars, lang + " " + k + " placeholders");
      }
    }
  });

  console.log(passed + " tests passed");
})();
