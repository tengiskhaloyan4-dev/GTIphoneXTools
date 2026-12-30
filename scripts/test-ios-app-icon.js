"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const sourcePath = path.join(root, "assets", "GTIphoneXTools-AppIcon.png");
const source = fs.readFileSync(sourcePath);
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
assert.deepEqual(source.subarray(0, 8), pngSignature, "app icon source must be a PNG");
assert.equal(source.toString("ascii", 12, 16), "IHDR", "PNG must contain a valid image header");
const width = source.readUInt32BE(16);
const height = source.readUInt32BE(20);
assert.equal(width, height, "app icon source must be square");
assert.ok(width >= 1024, "app icon source must be at least 1024px for App Store use");

const installer = fs.readFileSync(path.join(__dirname, "install-ios-app-icon.js"), "utf8");
assert.match(installer, /GTIphoneXTools-AppIcon\.png/);
assert.doesNotMatch(installer, /GTIphoneXTools-Christmas-AppIcon\.svg/);
assert.match(installer, /const iconSizes = \[([\s\S]*?)\n\];/);
const iconSizesSource = installer.match(/const iconSizes = \[([\s\S]*?)\n\];/)[1];
const iconSlots = [...iconSizesSource.matchAll(/^\s*\["(?:iphone|ipad|ios-marketing)"/gm)];
assert.equal(iconSlots.length, 18, "all iPhone, iPad, and marketing icon sizes must be generated");
assert.match(installer, /\["ios-marketing", "1024x1024", "1x", 1024\]/);
assert.match(installer, /outputWidth !== pixels \|\| outputHeight !== pixels/);

console.log(`Verified ${width}x${height} source PNG and all ${iconSlots.length} configured iOS icon slots.`);
