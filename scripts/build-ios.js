const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const iosDir = path.join(process.cwd(), "ios");
const webDir = path.join(process.cwd(), "www");
const webAssetsDir = path.join(webDir, "assets");
const webKeyboardDir = path.join(webDir, "ios-keyboard");
const webTrackerDir = path.join(webDir, "ios-tracker");
const webVoiceDir = path.join(webDir, "voice", "Lines");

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
for (const file of ["index.html", "chat-tracker.js", "chat-tracker.json", "manifest.json", "icon.svg", "voice-lines.js"]) {
  const source = path.join(process.cwd(), file);
  if (fs.existsSync(source)) {
    fs.copyFileSync(source, path.join(webDir, file));
  }
}
fs.mkdirSync(webAssetsDir, { recursive: true });
fs.copyFileSync(
  path.join(process.cwd(), "assets", "GTIphoneXTools-AppIcon.jpg"),
  path.join(webAssetsDir, "GTIphoneXTools-AppIcon.jpg")
);
fs.mkdirSync(webKeyboardDir, { recursive: true });
fs.copyFileSync(
  path.join(process.cwd(), "ios-keyboard", "GrandMap.jpg"),
  path.join(webKeyboardDir, "GrandMap.jpg")
);
fs.copyFileSync(
  path.join(process.cwd(), "ios-keyboard", "teleport-coordinates.json"),
  path.join(webKeyboardDir, "teleport-coordinates.json")
);
fs.mkdirSync(webTrackerDir, { recursive: true });
fs.mkdirSync(webVoiceDir, { recursive: true });
for (let index = 1; index <= 90; index++) {
  const name = String(index).padStart(3, "0") + ".mp3";
  const source = path.join(process.cwd(), name);
  if (!fs.existsSync(source) || fs.statSync(source).size < 1000) {
    throw new Error("Missing or invalid recorded voice clip: " + name);
  }
  fs.copyFileSync(source, path.join(webVoiceDir, name));
}
if (fs.readdirSync(webVoiceDir).filter(name => /^\d{3}\.mp3$/.test(name)).length !== 90) {
  throw new Error("Expected exactly 90 recorded voice clips in the iOS web bundle");
}
for (const file of ["ChatTrackerCore.js", "ChatTrackerRuntime.js"]) {
  fs.copyFileSync(
    path.join(process.cwd(), "ios-tracker", file),
    path.join(webTrackerDir, file)
  );
}
runCap(["sync", "ios"]);

const iconResult = spawnSync(process.execPath, ["scripts/install-ios-app-icon.js"], {
  cwd: process.cwd(),
  stdio: "inherit"
});
if (iconResult.error) {
  console.error(iconResult.error.message);
  process.exit(1);
}
if (typeof iconResult.status === "number" && iconResult.status !== 0) {
  process.exit(iconResult.status);
}
