"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "teleport-coordinates.json");
const data = JSON.parse(fs.readFileSync(root, "utf8"));
const { calibration, coordinates, playableArea } = data;

assert.equal(data.schemaVersion, 1);
assert.equal(coordinates.length, 1891);
assert.deepEqual(
  coordinates.map((point) => point.id),
  Array.from({ length: 1891 }, (_, index) => index + 1),
  "all Android point IDs must be present, unique, and ordered"
);
assert.ok(coordinates.every((point) => [point.x, point.y, point.z].every(Number.isFinite)));
assert.equal(playableArea.length, 42);

const h = calibration.iosToAndroidHomography;
const a = calibration.androidPixelToWorld;
const scale = calibration.androidSourceImageSize / calibration.referenceImageSize;

function imageToWorld(point) {
  const denominator = h[6] * point.x + h[7] * point.y + h[8];
  assert.ok(Number.isFinite(denominator) && Math.abs(denominator) > 1e-6);
  const androidX = (h[0] * point.x + h[1] * point.y + h[2]) / denominator * scale;
  const androidY = (h[3] * point.x + h[4] * point.y + h[5]) / denominator * scale;
  return {
    x: a[0] * androidX + a[1] * androidY + a[2],
    y: a[3] * androidX + a[4] * androidY + a[5]
  };
}

function nearest(point) {
  return coordinates.reduce((best, candidate) => {
    const dx = candidate.x - point.x;
    const dy = candidate.y - point.y;
    const distance = dx * dx + dy * dy;
    if (distance < best.distance || (distance === best.distance && candidate.id < best.point.id)) {
      return { point: candidate, distance };
    }
    return best;
  }, { point: coordinates[0], distance: Infinity }).point;
}

function insidePlayableArea(point) {
  let inside = false;
  let previous = playableArea[playableArea.length - 1];
  for (const current of playableArea) {
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    const lengthSquared = dx * dx + dy * dy;
    const projection = (point.x - previous.x) * dx + (point.y - previous.y) * dy;
    const cross = (point.x - previous.x) * dy - (point.y - previous.y) * dx;
    if (lengthSquared > 0 &&
        projection >= -lengthSquared * 0.0001 &&
        projection <= lengthSquared * 1.0001 &&
        Math.abs(cross) <= Math.sqrt(lengthSquared)) {
      return true;
    }
    if ((current.y > point.y) !== (previous.y > point.y)) {
      const crossingX = (previous.x - current.x) * (point.y - current.y) /
        (previous.y - current.y) + current.x;
      if (point.x < crossingX) inside = !inside;
    }
    previous = current;
  }
  return inside;
}

const sourcePoints = new Map([
  [1, [380, 1805, 14]],
  [2, [399.25, 1856, 13.375]],
  [42, [860.875, -770, 43.125]],
  [1024, [1888, 2303.25, 17.875]],
  [1891, [2161.71, -1535.8, 47.776]]
]);
for (const [id, expected] of sourcePoints) {
  const point = coordinates[id - 1];
  assert.deepEqual([point.x, point.y, point.z], expected, `Android point ${id} must remain unchanged`);
}

for (const point of coordinates) {
  const stableDuplicate = coordinates.find((candidate) => candidate.x === point.x && candidate.y === point.y);
  assert.equal(
    nearest({ x: point.x, y: point.y }).id,
    stableDuplicate.id,
    `point ${point.id} must resolve to the stable first ID for an exact duplicate`
  );
}

const controls = [
  { id: 509, image: { x: 239.089, y: 88.303 } },
  { id: 603, image: { x: 117.627, y: 265.319 } },
  { id: 1623, image: { x: 61.180, y: 608.990 } },
  { id: 774, image: { x: 235.023, y: 938.112 } },
  { id: 1657, image: { x: 465.007, y: 124.654 } },
  { id: 1741, image: { x: 353.615, y: 493.988 } },
  { id: 1715, image: { x: 393.136, y: 624.472 } },
  { id: 771, image: { x: 283.326, y: 953.319 } },
  { id: 367, image: { x: 554.620, y: 236.040 } },
  { id: 15, image: { x: 524.462, y: 262.115 } },
  { id: 1851, image: { x: 638.031, y: 684.668 } },
  { id: 1632, image: { x: 642.072, y: 904.143 } },
  { id: 1037, image: { x: 825.063, y: 175.210 } },
  { id: 251, image: { x: 978.378, y: 495.122 } },
  { id: 61, image: { x: 785.102, y: 653.583 } },
  { id: 1326, image: { x: 929.684, y: 797.329 } }
];

for (const control of controls) {
  const world = imageToWorld(control.image);
  assert.ok(insidePlayableArea(world), `control ${control.id} must be inside the playable area`);
  assert.equal(nearest(world).id, control.id, `control ${control.id} must select its Android point`);
}

const aspectFit = { x: 63, y: 0, width: 140, height: 140 };
function tapToReference(viewPoint) {
  assert.ok(
    viewPoint.x >= aspectFit.x && viewPoint.x <= aspectFit.x + aspectFit.width &&
    viewPoint.y >= aspectFit.y && viewPoint.y <= aspectFit.y + aspectFit.height,
    "letterbox taps must not produce a map coordinate"
  );
  return {
    x: (viewPoint.x - aspectFit.x) / aspectFit.width * calibration.referenceImageSize,
    y: (viewPoint.y - aspectFit.y) / aspectFit.height * calibration.referenceImageSize
  };
}

function assertImagePoint(actual, expected, context) {
  assert.ok(Math.abs(actual.x - expected.x) < 1e-9, `${context}: source image x must be stable`);
  assert.ok(Math.abs(actual.y - expected.y) < 1e-9, `${context}: source image y must be stable`);
}

for (const control of controls) {
  const unzoomed = {
    x: aspectFit.x + control.image.x / calibration.referenceImageSize * aspectFit.width,
    y: aspectFit.y + control.image.y / calibration.referenceImageSize * aspectFit.height
  };
  assertImagePoint(tapToReference(unzoomed), control.image, "aspect-fit mapping");

  for (const zoom of [1, 2.5, 5]) {
    const contentOffset = { x: 11.25 * zoom, y: 23.5 * zoom };
    const displayed = {
      x: aspectFit.x + control.image.x / calibration.referenceImageSize * aspectFit.width,
      y: aspectFit.y + control.image.y / calibration.referenceImageSize * aspectFit.height
    };
    const viewportPoint = {
      x: displayed.x * zoom - contentOffset.x,
      y: displayed.y * zoom - contentOffset.y
    };
    const recoveredImageViewPoint = {
      x: (viewportPoint.x + contentOffset.x) / zoom,
      y: (viewportPoint.y + contentOffset.y) / zoom
    };
    assertImagePoint(tapToReference(recoveredImageViewPoint), control.image, `zoom ${zoom} and pan`);
    assert.equal(nearest(imageToWorld(tapToReference(recoveredImageViewPoint))).id, control.id);
  }
}

assert.equal(insidePlayableArea(imageToWorld({ x: 500, y: 500 })), true);
assert.equal(insidePlayableArea(imageToWorld({ x: 0, y: 0 })), false, "map corners outside the game area must be rejected");
assert.throws(() => tapToReference({ x: 20, y: 70 }), /letterbox taps/);

function command(point) {
  const number = (value) => Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
  return `/pos ${number(point.x)} ${number(point.y)} ${number(point.z)}`;
}
assert.equal(command(coordinates[1]), "/pos 399.25 1856 13.375");
assert.equal(command(coordinates[0]), "/pos 380 1805 14");

const swift = fs.readFileSync(path.join(__dirname, "KeyboardViewController.swift"), "utf8");
assert.match(swift, /private func nearestTeleportCoordinate/);
assert.match(swift, /nearestTeleportCoordinate\(to: worldPoint, in: data\.coordinates\)/);
assert.doesNotMatch(swift, /let anchors: \[/, "the old seven-anchor fallback must be removed");
assert.doesNotMatch(swift, /let weights = distances\.map/, "inverse-distance interpolation must be removed");
assert.match(
  fs.readFileSync(path.join(__dirname, "../scripts/add_keyboard_extension.rb"), "utf8"),
  /teleport-coordinates\.json[\s\S]*?resources_build_phase/,
  "the complete database must be copied into the keyboard extension bundle"
);
assert.match(
  fs.readFileSync(path.join(__dirname, "../scripts/build-ios.js"), "utf8"),
  /teleport-coordinates\.json/,
  "Capacitor sync must package the coordinate database"
);

console.log(`Verified ${coordinates.length} Android coordinates, ${controls.length} map controls, zoom/pan invariance, bounds and /pos formatting.`);
