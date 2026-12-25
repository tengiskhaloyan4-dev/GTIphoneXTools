"use strict";
// Tests for the in-app release metadata and IPA manifest generator.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const rel = require("./release-update");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
assert.match(html, /window\.GTI_APP_BUILD = window\.GTI_APP_BUILD \|\| \{[^}]*\};/, "app build marker exists");

const stamped = rel.stampHtml(html, 795);
assert.match(stamped, /window\.GTI_APP_BUILD = \{ version: "1\.0\.795", build: 795 \};/);
assert.equal(rel.stampHtml(stamped, 796).match(/build: 796/).length, 1, "re-stamping is idempotent");
assert.throws(() => rel.stampHtml("<html></html>", 1), /marker/);
assert.equal(rel.versionFor(42, { version: "1.2.0" }), "1.2.42");

const ipaPath = path.join(os.tmpdir(), "gti-test.ipa");
const ipa = Buffer.from("pretend-ipa-contents");
fs.writeFileSync(ipaPath, ipa);
const sha = crypto.createHash("sha256").update(ipa).digest("hex");
const manifest = rel.buildManifest({ ipaPath, build: 9, notes: "test notes", now: new Date("2026-12-25T00:00:00.000Z") });
assert.equal(manifest.sha256, sha);
assert.equal(manifest.size, ipa.length);
assert.equal(manifest.build, 9);
assert.equal(manifest.version, "1.0.9");
assert.equal(manifest.publishedAt, "2026-12-25T00:00:00.000Z");
assert.match(manifest.ipaUrl, /tengiskhaloyan4-dev\/GTIphoneXTools\/releases\/download\/build-9\/GTIphoneXTools\.ipa$/);
fs.rmSync(ipaPath, { force: true });
console.log("app release metadata tests passed");
