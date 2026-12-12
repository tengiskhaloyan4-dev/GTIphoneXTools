const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const iosDir = path.join(process.cwd(), "ios");
const webDir = path.join(process.cwd(), "www");

function runCap(args) {
  const result = spawnSync(npx, ["cap", ...args], {
    cwd: process.cwd(),
    stdio: "inherit"
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (typeof result.status === "number" && result.status !== 0) {
    process.exit(result.status);
  }
}

if (!fs.existsSync(iosDir)) {
  runCap(["add", "ios"]);
}

fs.mkdirSync(webDir, { recursive: true });
for (const file of ["index.html", "chat-tracker.js", "chat-tracker.json", "manifest.json", "icon.svg"]) {
  const source = path.join(process.cwd(), file);
  if (fs.existsSync(source)) {
    fs.copyFileSync(source, path.join(webDir, file));
  }
}
runCap(["sync", "ios"]);
