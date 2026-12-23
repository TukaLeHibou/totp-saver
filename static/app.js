// app.js: user interface. Only network access: fetch("/api/...") to this same server.
// Every displayed text goes through textContent (never innerHTML).
"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const t = I18N.t;
  const LOCK_AFTER_MS = 2 * 60 * 1000;   // lock after 2 minutes without activity

  let state = null;     // { k: {salt, iter, keys}, accounts: [...] } once unlocked
  let busy = false;
  let lastActivity = Date.now();

  function show(view) {
    for (const v of ["v-create", "v-unlock", "v-main"]) $(v).hidden = v !== view;
  }

  function say(text, isError = false) {
    $("msg").textContent = text || "";
    $("msg").className = isError ? "err" : "";
  }

  function fail(key, vars) {
    const e = new Error(key);
    e.key = key;
    e.vars = vars || {};
    return e;
  }

  // Prevents two actions at once and shows errors.
  function guard(fn) {
    return async (e) => {
      if (e) e.preventDefault();
      if (busy) return;
      busy = true;
      document.body.classList.add("busy");
      try {
        await fn(e);
      } catch (err) {
        say(I18N.error(err), true);
      } finally {
        busy = false;
        document.body.classList.remove("busy");
      }
    };
  }

  // ---------- server exchanges ----------

  function httpError(r) {
    if (r.status === 429) return fail("msg.tooMany");
    return fail("msg.server", { code: r.status });
  }

  async function fetchStatus() {
    const r = await fetch("/api/status", { cache: "no-store" });
    if (!r.ok) throw httpError(r);
    return (await r.text()).trim();
  }

  async function fetchVault(token) {
    const r = await fetch("/api/vault", { cache: "no-store", headers: { "X-Token": token } });
    if (r.status === 403) throw fail("msg.badPass");
    if (!r.ok) throw httpError(r);
    return r.text();
  }

  // next: new keys (passphrase change). setup: setup code (vault creation).
  async function save(next, setup) {
    const target = next || state.k;
    const vault = await Core.seal(target, state.accounts);
    const headers = { "Content-Type": "text/plain;charset=utf-8", "X-Token": state.k.keys.token };
    if (next) headers["X-New-Token"] = next.keys.token;
    if (setup) headers["X-Setup-Code"] = setup;
    const r = await fetch("/api/vault", { method: "PUT", headers, body: vault, cache: "no-store" });
    if (r.status === 429) throw fail("msg.tooMany");
    if (r.status === 403 && setup) throw fail("msg.badSetup");
    if (!r.ok) throw fail("msg.saveRefused", { code: r.status });
    if (next) state.k = next;
  }

  // ---------- account list ----------

  function render() {
    const ul = $("list");
    ul.replaceChildren();
    const q = $("filter").value.trim().toLowerCase();
    state.accounts.forEach((a, idx) => {
      const who = a.name;
      if (q && !(a.issuer + " " + who).toLowerCase().includes(q)) return;

      const li = document.createElement("li");
      const info = document.createElement("div");
      info.className = "who";
      const title = document.createElement("strong");
      title.textContent = a.issuer || who || t("noname");
      info.append(title);
      if (a.issuer && who) {
        const sub = document.createElement("span");
        sub.textContent = who;
        info.append(sub);
      }

      const code = document.createElement("button");
      code.type = "button";
      code.className = "code";
      code.dataset.idx = idx;
      code.title = t("copyTitle");

      const left = document.createElement("span");
      left.className = "left";

      const actions = document.createElement("div");
      actions.className = "actions";
      if (a.type === "hotp") {
        const next = document.createElement("button");
        next.type = "button";
        next.className = "next";
        next.dataset.idx = idx;
        next.textContent = t("next");
        actions.append(next);
      }
      const del = document.createElement("button");
      del.type = "button";
      del.className = "del";
      del.dataset.idx = idx;
      del.textContent = t("del");
      actions.append(del);

      li.append(info, code, left, actions);
      ul.append(li);
    });
    $("count").textContent = t("count", { n: state.accounts.length });
    tick();
  }

  async function tick() {
    if (!state) return;
    const now = Date.now();
    for (const btn of document.querySelectorAll("#list .code")) {
      const a = state.accounts[Number(btn.dataset.idx)];
      const left = btn.nextElementSibling;
      try {
        const value = a.type === "hotp"
          ? await Core.hotp(a.secret, a.counter, a.digits, a.algo)
          : await Core.totp(a, now);
        btn.dataset.code = value;
        btn.textContent = value.length === 6 ? value.slice(0, 3) + " " + value.slice(3) : value;
        left.textContent = a.type === "hotp"
          ? t("counter", { n: a.counter })
          : t("seconds", { s: a.period - Math.floor(now / 1000) % a.period });
      } catch (err) {
        btn.dataset.code = "";
        btn.textContent = t("unavailable");
        left.textContent = I18N.error(err);
      }
    }
  }

  // ---------- actions ----------

  function lock() {
    state = null;
    location.reload(); // clears the page memory
  }

  async function start() {
    const sel = $("lang");
    for (const [code, name] of Object.entries(I18N.names)) sel.append(new Option(name, code));
    sel.value = I18N.lang;
    sel.addEventListener("change", () => {
      I18N.set(sel.value);
      if (state) render();
    });
    I18N.apply();

    if (!window.isSecureContext || !window.crypto || !crypto.subtle) {
      say(t("msg.https"), true);
      return;
    }
    const status = await fetchStatus();
    show(status === "setup" ? "v-create" : "v-unlock");
    (status === "setup" ? $("c-setup") : $("u-pass")).focus();
  }

  $("f-create").addEventListener("submit", guard(async () => {
    const setup = $("c-setup").value.trim().toUpperCase();
    const p1 = $("c-pass").value, p2 = $("c-pass2").value;
    if (p1.length < 12) throw fail("msg.min");
    if (p1 !== p2) throw fail("msg.mismatch");
    say(t("msg.deriving"));
    state = { k: await Core.newKeys(p1), accounts: [] };
    try {
      await save(null, setup);
    } catch (err) {
      state = null;
      throw err;
    }
    for (const id of ["c-setup", "c-pass", "c-pass2"]) $(id).value = "";
    say(t("msg.created"));
    show("v-main");
    render();
  }));

  $("f-unlock").addEventListener("submit", guard(async () => {
    say(t("msg.deriving"));
    const k = await Core.keysFromParams(await fetchStatus(), $("u-pass").value);
    const accounts = await Core.unseal(await fetchVault(k.keys.token), k);
    $("u-pass").value = "";
    state = { k, accounts };
    say("");
    show("v-main");
    render();
  }));

  async function importText(text) {
    const found = Core.parseImport(text);
    const key = (a) => a.type + "|" + a.secret + "|" + a.issuer + "|" + a.name;
    const known = new Set(state.accounts.map(key));
    let added = 0;
    for (const a of found) {
      if (known.has(key(a))) continue;
      state.accounts.push(a);
      known.add(key(a));
      added++;
    }
    if (added) await save();
    render();
    say(t("msg.imported", { added, skipped: found.length - added }));
  }

  $("f-import").addEventListener("submit", guard(async () => {
    await importText($("i-text").value);
    $("i-text").value = "";
  }));

  // QR code images, read in the page itself: nothing is uploaded.
  // qr.js reads screenshots everywhere; BarcodeDetector, when the browser has one, is tried first.
  async function readQr(file) {
    const bitmap = await createImageBitmap(file);
    try {
      if ("BarcodeDetector" in window) {
        try {
          const codes = await new BarcodeDetector({ formats: ["qr_code"] }).detect(bitmap);
          if (codes.length) return codes.map((c) => c.rawValue);
        } catch { /* fall back to qr.js */ }
      }
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      const text = QR.decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
      return text ? [text] : [];
    } finally {
      bitmap.close();
    }
  }

  $("i-image").addEventListener("change", guard(async () => {
    const files = [...$("i-image").files];
    $("i-image").value = "";
    if (!files.length) return;
    const links = [];
    for (const file of files) links.push(...(await readQr(file)));
    const found = links.filter((v) => /^otpauth(-migration)?:\/\//.test(v));
    if (!found.length) throw fail("msg.noQr");
    await importText(found.join("\n"));
  }));

  $("list").addEventListener("click", guard(async (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const idx = Number(btn.dataset.idx);
    const a = state.accounts[idx];
    if (btn.classList.contains("code")) {
      if (!btn.dataset.code) return;
      await navigator.clipboard.writeText(btn.dataset.code);
      say(t("msg.copied"));
    } else if (btn.classList.contains("next")) {
      a.counter += 1;
      await save();
      render();
    } else if (btn.classList.contains("del")) {
      if (!confirm(t("msg.confirmDel", { name: a.issuer || a.name }))) return;
      state.accounts.splice(idx, 1);
      await save();
      render();
      say(t("msg.deleted"));
    }
  }));

  $("filter").addEventListener("input", () => render());
  $("b-lock").addEventListener("click", lock);

  $("b-export").addEventListener("click", () => {
    $("e-text").value = state.accounts.map(Core.toOtpauth).join("\n");
    $("e-text").hidden = false;
  });

  $("f-pass").addEventListener("submit", guard(async () => {
    const check = await Core.deriveKeys($("p-old").value, state.k.salt, state.k.iter);
    if (check.token !== state.k.keys.token) throw fail("msg.oldWrong");
    const p1 = $("p-new").value, p2 = $("p-new2").value;
    if (p1.length < 12) throw fail("msg.min");
    if (p1 !== p2) throw fail("msg.mismatch");
    say(t("msg.deriving"));
    await save(await Core.newKeys(p1));
    for (const id of ["p-old", "p-new", "p-new2"]) $(id).value = "";
    say(t("msg.changed"));
  }));

  // Auto-lock and code refresh.
  for (const ev of ["pointerdown", "keydown"]) {
    document.addEventListener(ev, () => { lastActivity = Date.now(); });
  }
  setInterval(() => {
    if (!state) return;
    if (Date.now() - lastActivity > LOCK_AFTER_MS) lock();
    else tick();
  }, 1000);

  start().catch((err) => say(I18N.error(err), true));
})();
