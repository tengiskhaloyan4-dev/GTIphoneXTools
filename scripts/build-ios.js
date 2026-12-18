const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const iosDir = path.join(process.cwd(), "ios");
const webDir = path.join(process.cwd(), "www");
const webAssetsDir = path.join(webDir, "assets");
const webKeyboardDir = path.join(webDir, "ios-keyboard");
const webTrackerDir = path.join(webDir, "ios-tracker");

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
for (const file of ["index.html", "chat-tracker.js", "chat-tracker.json", "manifest.json", "icon.svg", "update-client.js"]) {
  const source = path.join(process.cwd(), file);
  if (fs.existsSync(source)) {
    fs.copyFileSync(source, path.join(webDir, file));
  }
}
const appHtmlPath = path.join(webDir, "index.html");
const appHtml = fs.readFileSync(appHtmlPath, "utf8");
const buildNumber = String(process.env.GTI_BUILD_NUMBER || "0").replace(/[^0-9]/g, "") || "0";
fs.writeFileSync(appHtmlPath, appHtml.replace('data-gti-build="0"', `data-gti-build="${buildNumber}"`));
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
fs.mkdirSync(webTrackerDir, { recursive: true });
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
