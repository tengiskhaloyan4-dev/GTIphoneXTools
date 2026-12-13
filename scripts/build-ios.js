const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const iosDir = path.join(process.cwd(), "ios");
const webDir = path.join(process.cwd(), "www");
const webAssetsDir = path.join(webDir, "assets");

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
fs.mkdirSync(webAssetsDir, { recursive: true });
fs.copyFileSync(
  path.join(process.cwd(), "assets", "GTIphoneXTools-AppIcon.jpg"),
  path.join(webAssetsDir, "GTIphoneXTools-AppIcon.jpg")
);

const reportMappingSource = path.join(
  process.cwd(),
  "templates",
  "report-answer-mapping.json"
);
if (fs.existsSync(reportMappingSource)) {
  const templatesDir = path.join(webDir, "templates");
  fs.mkdirSync(templatesDir, { recursive: true });
  fs.copyFileSync(
    reportMappingSource,
    path.join(templatesDir, "report-answer-mapping.json")
  );
} else {
  console.error("Missing templates/report-answer-mapping.json");
  process.exit(1);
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
