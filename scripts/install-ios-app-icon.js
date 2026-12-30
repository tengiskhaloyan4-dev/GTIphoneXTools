"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = process.cwd();
const source = path.join(root, "assets", "GTIphoneXTools-AppIcon.png");
const appIconSet = path.join(
  root,
  "ios",
  "App",
  "App",
  "Assets.xcassets",
  "AppIcon.appiconset"
);
const generatedPrefix = "GTIphoneXTools-AppIcon-";

const iconSizes = [
  ["iphone", "20x20", "2x", 40],
  ["iphone", "20x20", "3x", 60],
  ["iphone", "29x29", "2x", 58],
  ["iphone", "29x29", "3x", 87],
  ["iphone", "40x40", "2x", 80],
  ["iphone", "40x40", "3x", 120],
  ["iphone", "60x60", "2x", 120],
  ["iphone", "60x60", "3x", 180],
  ["ipad", "20x20", "1x", 20],
  ["ipad", "20x20", "2x", 40],
  ["ipad", "29x29", "1x", 29],
  ["ipad", "29x29", "2x", 58],
  ["ipad", "40x40", "1x", 40],
  ["ipad", "40x40", "2x", 80],
  ["ipad", "76x76", "1x", 76],
  ["ipad", "76x76", "2x", 152],
  ["ipad", "83.5x83.5", "2x", 167],
  ["ios-marketing", "1024x1024", "1x", 1024]
];

if (!fs.existsSync(source)) {
  throw new Error(`App icon source image not found: ${source}`);
}

const dimensions = spawnSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", source], {
  encoding: "utf8"
});
if (dimensions.error || dimensions.status !== 0) {
  throw new Error(`Unable to read app icon dimensions: ${dimensions.stderr || dimensions.error?.message || "unknown sips error"}`);
}
const width = Number(dimensions.stdout.match(/pixelWidth:\s*(\d+)/)?.[1]);
const height = Number(dimensions.stdout.match(/pixelHeight:\s*(\d+)/)?.[1]);
if (!Number.isInteger(width) || width < 1024 || width !== height) {
  throw new Error(`App icon must be a square image at least 1024px wide; got ${width}x${height}.`);
}

if (!fs.existsSync(path.join(root, "ios", "App", "App.xcodeproj"))) {
  throw new Error("Generate the iOS project with Capacitor before installing its app icon.");
}

fs.mkdirSync(appIconSet, { recursive: true });
const manifestPath = path.join(appIconSet, "Contents.json");
const previousManifest = fs.existsSync(manifestPath)
  ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
  : { images: [] };

const images = iconSizes.map(([idiom, size, scale, pixels]) => {
  const filename = `${generatedPrefix}${idiom}-${size.replaceAll(".", "_")}-${scale}.png`;
  const result = spawnSync(
    "sips",
    ["-s", "format", "png", "-z", String(pixels), String(pixels), source, "--out", path.join(appIconSet, filename)],
    { encoding: "utf8" }
  );

  if (result.error) {
    throw new Error(`Unable to generate iOS app icon (${pixels}px): ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      `Unable to generate iOS app icon (${pixels}px): ${result.stderr || result.stdout}`
    );
  }
  const output = path.join(appIconSet, filename);
  if (!fs.existsSync(output) || fs.statSync(output).size === 0) {
    throw new Error(`iOS app icon output is missing or empty: ${output}`);
  }
  const outputDimensions = spawnSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", output], {
    encoding: "utf8"
  });
  const outputWidth = Number(outputDimensions.stdout?.match(/pixelWidth:\s*(\d+)/)?.[1]);
  const outputHeight = Number(outputDimensions.stdout?.match(/pixelHeight:\s*(\d+)/)?.[1]);
  if (outputDimensions.error || outputDimensions.status !== 0 ||
      outputWidth !== pixels || outputHeight !== pixels) {
    throw new Error(`Generated app icon has incorrect dimensions: ${output}`);
  }

  return { filename, idiom, size, scale };
});

fs.writeFileSync(
  manifestPath,
  `${JSON.stringify({ images, info: { author: "xcode", version: 1 } }, null, 2)}\n`
);

const currentFiles = new Set(images.map((image) => image.filename));
for (const filename of (previousManifest.images || []).map((image) => image.filename)) {
  if (filename && filename.startsWith(generatedPrefix) && !currentFiles.has(filename)) {
    fs.rmSync(path.join(appIconSet, filename), { force: true });
  }
}

const requiredIcon = path.join(appIconSet, `${generatedPrefix}ios-marketing-1024x1024-1x.png`);
if (!fs.existsSync(requiredIcon) || fs.statSync(requiredIcon).size === 0) {
  throw new Error("The 1024px App Store icon was not generated.");
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (manifest.images.length !== iconSizes.length ||
    !manifest.images.some((image) => image.filename === path.basename(requiredIcon))) {
  throw new Error("The iOS AppIcon manifest is incomplete.");
}

console.log(`Installed and verified ${images.length} iOS app icon sizes from ${source}`);
