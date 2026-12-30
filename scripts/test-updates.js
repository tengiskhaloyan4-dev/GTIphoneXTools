"use strict";
// Tests for the update/release pipeline that is actually present in this repository.
// The former test tried to extract a removed GTIUpdater inline script from index.html.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const rel = require("./release-update");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const manifestPath = path.join(root, "update-manifest.json");

assert.ok(html.includes("</head>"), "index.html must have a closing head tag for build marker insertion");

const build = 42;
const expectedVersion = rel.versionFor(build, pkg);
assert.equal(expectedVersion, "1.0.42");

// Version stamping must insert a missing marker, update it, and remain idempotent.
const stamped = rel.stampHtml(html, build);
assert.ok(stamped.includes('window.GTI_APP_BUILD = { version: "1.0.42", build: 42 };'));
const restamped = rel.stampHtml(stamped, 43);
assert.equal((restamped.match(/build: 43/g) || []).length, 1);
const inserted = rel.stampHtml("<html><head></head><body></body></html>", 1);
assert.ok(inserted.includes('<script id="gti-app-build">'));
assert.ok(inserted.includes('window.GTI_APP_BUILD = { version: "1.0.1", build: 1 };'));
assert.ok(inserted.includes("</script>"));
assert.throws(() => rel.stampHtml("<html></html>", 1), /head closing tag/);

// A release manifest must describe the exact IPA bytes and provide a stable URL.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gti-update-test-"));
try {
  const ipaPath = path.join(tmpDir, "GTIphoneXTools.ipa");
  const ipa = Buffer.from("test IPA payload for GTIphoneXTools");
  fs.writeFileSync(ipaPath, ipa);
  const sha = crypto.createHash("sha256").update(ipa).digest("hex");
  const manifest = rel.buildManifest({
    ipaPath,
    build,
    notes: "Тестовая сборка",
    now: new Date("2026-12-20T00:00:00.000Z")
  });

  assert.equal(manifest.version, expectedVersion);
  assert.equal(manifest.build, build);
  assert.equal(manifest.tag, "build-42");
  assert.equal(manifest.sha256, sha);
  assert.equal(manifest.size, ipa.length);
  assert.equal(manifest.notes, "Тестовая сборка");
  assert.equal(manifest.publishedAt, "2026-12-20T00:00:00.000Z");
  assert.equal(
    manifest.ipaUrl,
    "https://github.com/mialidwig6767-prog/GTIphoneXTools/releases/download/build-42/GTIphoneXTools.ipa"
  );
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// The checked-in manifest may be an empty placeholder or a complete published release.
const checkedInManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
assert.ok(checkedInManifest && typeof checkedInManifest === "object");
assert.equal(typeof checkedInManifest.build, "number");
assert.equal(typeof checkedInManifest.ipaUrl, "string");
assert.equal(typeof checkedInManifest.sha256, "string");
if (checkedInManifest.ipaUrl === "") {
  assert.equal(checkedInManifest.sha256, "", "placeholder manifest must not advertise an IPA checksum");
  assert.equal(checkedInManifest.size, 0, "placeholder manifest must not advertise an IPA size");
} else {
  assert.ok(Number.isSafeInteger(checkedInManifest.build) && checkedInManifest.build > 0);
  assert.equal(checkedInManifest.tag, `build-${checkedInManifest.build}`);
  assert.equal(
    checkedInManifest.ipaUrl,
    `https://github.com/mialidwig6767-prog/GTIphoneXTools/releases/download/${checkedInManifest.tag}/GTIphoneXTools.ipa`
  );
  assert.match(checkedInManifest.sha256, /^[a-f0-9]{64}$/);
  assert.ok(Number.isSafeInteger(checkedInManifest.size) && checkedInManifest.size > 0);
  assert.ok(Number.isFinite(Date.parse(checkedInManifest.publishedAt)));
}

console.log("update release pipeline tests passed");
