// QR reader tests, with Node 20+ and qrencode: node tests/qr.test.js
// qrencode draws real QR codes (XPM images); qr.js must read back the exact text.
"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const QR = require("../static/qr.js");

// Parses an XPM image into { width, height, data } (RGBA), like canvas getImageData.
function xpm(text) {
  const lines = [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  const [w, h, ncolors, cpp] = lines[0].split(/\s+/).map(Number);
  const colors = {};
  for (let i = 1; i <= ncolors; i++) {
    const key = lines[i].slice(0, cpp);
    const hex = lines[i].match(/#([0-9A-Fa-f]{6})/)[1];
    colors[key] = [0, 2, 4].map((o) => parseInt(hex.slice(o, o + 2), 16));
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = lines[1 + ncolors + y];
    for (let x = 0; x < w; x++) {
      const [r, g, b] = colors[row.slice(x * cpp, x * cpp + cpp)];
      data.set([r, g, b, 255], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
}

function qrImage(text, args) {
  return xpm(execFileSync("qrencode", ["-t", "XPM", "-o", "-", ...args, text], { encoding: "latin1" }));
}

// Puts the code in a bigger white "screenshot", with dark shapes around it.
function screenshot(img, scale) {
  const W = img.width * scale + 300, H = img.height * scale + 700;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const ox = 150, oy = 400;
  for (let y = 0; y < img.height * scale; y++) {
    for (let x = 0; x < img.width * scale; x++) {
      const s = ((Math.floor(y / scale) * img.width) + Math.floor(x / scale)) * 4;
      data.set(img.data.subarray(s, s + 4), ((oy + y) * W + ox + x) * 4);
    }
  }
  const box = (x0, y0, w, h, v) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([v, v, v, 255], (y * W + x) * 4);
  };
  box(20, 30, 260, 40, 30);       // a title bar
  box(40, 120, 18, 18, 0);        // an icon
  for (let i = 0; i < 12; i++) box(30 + i * 22, 200, 12, 30, 60); // some "text"
  box(100, H - 120, 200, 60, 20); // a button
  return { width: W, height: H, data };
}

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log("ok   " + name);
  } catch (e) {
    console.error("FAIL " + name);
    console.error(e);
    process.exit(1);
  }
}

const b64 = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 97 + 13) & 0xff)).toString("base64");
const migration = (n) => "otpauth-migration://offline?data=" + encodeURIComponent(b64(n));

const cases = [
  ["short link", "otpauth://totp/A:b?secret=JBSWY3DPEHPK3PXP", []],
  ["numeric", "0123456789012345678901234567890", []],
  ["alphanumeric", "HELLO WORLD $%*+-./: 42", []],
  ["mixed segments", "ABCDEF123456789012345abcdef", []],
  ["UTF-8 bytes", "Compte é ü 日本 Ж", ["-8"]],
  ["Google export, 1 account", migration(60), []],
  ["Google export, 10 accounts", migration(600), []],
];

for (const level of ["L", "M", "Q", "H"]) {
  for (const [name, text, extra] of cases) {
    test(`${name}, level ${level}`, () => {
      assert.equal(QR.decode(screenshot(qrImage(text, ["-l", level, "-s", "1", "-m", "4", ...extra]), 6)), text);
    });
  }
}

for (const ver of [1, 2, 6, 7, 10, 14, 20, 27, 32, 35, 40]) {
  test(`version ${ver}`, () => {
    const text = migration(40 + ver * 10);
    const scale = ver > 30 ? 4 : ver > 15 ? 5 : 8;
    assert.equal(QR.decode(screenshot(qrImage(text, ["-v", String(ver), "-l", "M", "-s", "1", "-m", "4"]), scale)), text);
  });
}

test("small modules (3 px)", () => {
  const text = migration(300);
  assert.equal(QR.decode(screenshot(qrImage(text, ["-s", "1", "-m", "4"]), 3)), text);
});

test("no QR code", () => {
  const img = screenshot({ width: 10, height: 10, data: new Uint8ClampedArray(400).fill(255) }, 4);
  assert.equal(QR.decode(img), null);
});

console.log(passed + " tests passed");
