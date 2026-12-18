"use strict";
// Tests for the in-app updater (index.html inline script) and the release script.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const rel = require("./release-update");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const src = /<script id="gti-update-checker">([\s\S]*?)<\/script>/.exec(html)[1];
const sandbox = { globalThis: null, console, crypto: crypto.webcrypto, Date, Promise, Uint8Array, Math, isFinite, Number, String, Object, Array, JSON, setTimeout, setInterval };
sandbox.globalThis = sandbox; sandbox.window = sandbox; sandbox.fetch = undefined;
vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const U = sandbox.GTIUpdater;
assert.ok(U, "GTIUpdater exposed");

const ipa = Buffer.from("pretend-ipa-contents");
const sha = crypto.createHash("sha256").update(ipa).digest("hex");
const good = { version: "1.0.9", build: 9, ipaUrl: "https://example.com/a.ipa", sha256: sha };

assert.ok(U.validManifest(good));
assert.ok(!U.validManifest({ ...good, sha256: "abc" }));
assert.ok(!U.validManifest({ ...good, ipaUrl: "http://insecure" }));
assert.ok(!U.validManifest({ ...good, ipaUrl: "" }));
assert.ok(!U.validManifest(null));
assert.ok(U.isNewer(good, { build: 8 }));
assert.ok(!U.isNewer(good, { build: 9 }));
assert.ok(!U.isNewer(good, { build: 10 }));
assert.ok(!U.isNewer({ ...good, sha256: "" }, { build: 1 }));          // placeholder manifest never prompts
assert.ok(!U.isNewer({ build: 0, ipaUrl: "", sha256: "" }, { build: 0 }));

const ab = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const mkFetch = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 500, json: async () => body, arrayBuffer: async () => ab(body) });

(async () => {
  assert.deepEqual((await U.verifyIpa(ab(ipa), sha)).ok, true);
  assert.deepEqual((await U.verifyIpa(ab(ipa), "0".repeat(64))).ok, false);
  assert.equal(Buffer.from(await U.downloadAndVerify(good, mkFetch(ipa))).toString(), "pretend-ipa-contents");
  await assert.rejects(U.downloadAndVerify({ ...good, sha256: "f".repeat(64) }, mkFetch(ipa)), /SHA-256/);
  await assert.rejects(U.downloadAndVerify(good, mkFetch(ipa, false)), /HTTP 500/);
  assert.equal((await U.checkForUpdate({ fetch: mkFetch(good), current: { build: 3 } })).build, 9);
  assert.equal(await U.checkForUpdate({ fetch: mkFetch(good), current: { build: 9 } }), null);
  await assert.rejects(U.checkForUpdate({ fetch: mkFetch({}, false), current: { build: 1 } }), /HTTP 500/);

  // release script
  assert.equal(rel.versionFor(42, { version: "1.2.0" }), "1.2.42");
  const stamped = rel.stampHtml(html, 42);
  assert.match(stamped, /window\.GTI_APP_BUILD = \{ version: "1\.0\.42", build: 42 \};/);
  assert.equal(rel.stampHtml(stamped, 43).match(/build: 43/).length, 1);       // idempotent re-stamp
  assert.throws(() => rel.stampHtml("<html></html>", 1), /marker/);
  const f = path.join(os.tmpdir(), "t.ipa"); fs.writeFileSync(f, ipa);
  const m = rel.buildManifest({ ipaPath: f, build: 9, notes: "n" });
  assert.equal(m.sha256, sha); assert.equal(m.build, 9);
  assert.match(m.ipaUrl, /tengiskhaloyan4-dev\/GTIphoneXTools\/releases\/download\/build-9\/GTIphoneXTools\.ipa$/);
  assert.ok(U.validManifest(m));
  assert.ok(!U.validManifest(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "update-manifest.json"), "utf8"))));
  console.log("app updater tests passed");
})().catch(e => { console.error(e); process.exit(1); });
