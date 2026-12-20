"use strict";
// Usage:
//   node scripts/release-update.js stamp <build>                  -> writes build/version into index.html
//   node scripts/release-update.js manifest <ipa> <build> [notes] -> writes update-manifest.json
const fs = require("node:fs");
const crypto = require("node:crypto");

const REPO = process.env.GITHUB_REPOSITORY || "tengiskhaloyan4-dev/GTIphoneXTools";

function versionFor(build, pkg = JSON.parse(fs.readFileSync("package.json", "utf8"))) {
  const [major, minor] = String(pkg.version || "1.0.0").split(".");
  return `${major || 1}.${minor || 0}.${build}`;
}

function stampHtml(html, build) {
  const line = `window.GTI_APP_BUILD = { version: "${versionFor(build)}", build: ${Number(build)} };`;
  const markerStart = html.indexOf("window.GTI_APP_BUILD");
  if (markerStart !== -1) {
    const markerEnd = html.indexOf(";", markerStart);
    if (markerEnd !== -1) return html.slice(0, markerStart) + line + html.slice(markerEnd + 1);
  }

  // Older app versions have no build marker. Insert one before the closing head tag.
  const headClose = html.toLowerCase().lastIndexOf("</head>");
  if (headClose === -1) throw new Error("HTML head closing tag not found");
  const script = `<script id="gti-app-build">\n${line}\n</script>\n`;
  return html.slice(0, headClose) + script + html.slice(headClose);
}

function buildManifest({ ipaPath, build, notes = "", tag = `build-${build}`, now = new Date() }) {
  const data = fs.readFileSync(ipaPath);
  return {
    version: versionFor(build),
    build: Number(build),
    tag,
    ipaUrl: `https://github.com/${REPO}/releases/download/${tag}/GTIphoneXTools.ipa`,
    sha256: crypto.createHash("sha256").update(data).digest("hex"),
    size: data.length,
    notes,
    publishedAt: now.toISOString()
  };
}

module.exports = { versionFor, stampHtml, buildManifest };

if (require.main === module) {
  const [cmd, a, b, c] = process.argv.slice(2);
  if (cmd === "stamp") {
    if (!/^\d+$/.test(a || "")) throw new Error("build number required");
    fs.writeFileSync("index.html", stampHtml(fs.readFileSync("index.html", "utf8"), a));
    console.log(`Stamped build ${a} (${versionFor(a)})`);
  } else if (cmd === "manifest") {
    if (!a || !/^\d+$/.test(b || "")) throw new Error("usage: manifest <ipa> <build> [notes]");
    const m = buildManifest({ ipaPath: a, build: b, notes: c || "" });
    fs.writeFileSync("update-manifest.json", JSON.stringify(m, null, 2) + "\n");
    console.log(`Wrote update-manifest.json for build ${b}, sha256 ${m.sha256}`);
  } else {
    throw new Error("unknown command");
  }
}
