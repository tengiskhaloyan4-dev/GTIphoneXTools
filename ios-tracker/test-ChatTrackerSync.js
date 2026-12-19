"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const group = "group.com.gtiphonextools.shared";
const read = file => fs.readFileSync(path.join(root, file), "utf8");

const entitlements = read("ios-native/App.entitlements");
assert.match(entitlements, new RegExp(`<string>${group.replaceAll(".", "\\.")}</string>`));

const keyboard = read("ios-keyboard/KeyboardViewController.swift");
const broadcast = read("ios-broadcast/SampleHandler.swift");
const nativePlugin = read("ios-native/SharedCommandsPlugin.swift");
const runtime = read("ios-tracker/ChatTrackerRuntime.js");
const core = read("ios-tracker/ChatTrackerCore.js");
for (const [name, source] of [
  ["keyboard", keyboard],
  ["ReplayKit", broadcast],
  ["app bridge", nativePlugin]
]) {
  assert.ok(source.includes(group), `${name} must use the shared App Group identifier`);
}

// Tracker action buttons must not synchronously replace their own view hierarchy.
assert.match(keyboard, /private func rebuildKeyboardAfterTrackerAction\(\) \{\s*DispatchQueue\.main\.async \{ \[weak self\] in\s*self\?\.buildKeyboard\(\)\s*\}\s*\}/,
  "Tracker keyboard rebuild must run after the current UIKit touch event");
const answeredAction = keyboard.match(/private func markTrackerReportAnswered\(\) \{([\s\S]*?)\n    \}\n\n    \/\/ Let UIKit/s);
const skippedAction = keyboard.match(/private func skipTrackerReport\(\) \{([\s\S]*?)\n    \}\n\n    private func decodeTrackerReport/s);
assert.ok(answeredAction && answeredAction[1].includes("rebuildKeyboardAfterTrackerAction()"),
  "marking a report answered must defer keyboard rebuilding");
assert.ok(skippedAction && skippedAction[1].includes("rebuildKeyboardAfterTrackerAction()"),
  "skipping a report must defer keyboard rebuilding");
assert.doesNotMatch(answeredAction?.[1] || "", /buildKeyboard\(\)/);
assert.doesNotMatch(skippedAction?.[1] || "", /buildKeyboard\(\)/);

assert.match(keyboard, /gtiTrackerNativeQueue/);
assert.match(keyboard, /keyboardTrackerAckVersion/);
assert.match(keyboard, /trackerSyncVersion/);
assert.match(broadcast, /gtiTrackerNativeQueue/);
assert.match(broadcast, /trackerSyncVersion/);
assert.match(nativePlugin, /gtiTrackerNativeQueue/);
assert.match(nativePlugin, /Tracker queue was not confirmed in the shared App Group/);
assert.match(nativePlugin, /keyboardTrackerAckVersion/);
assert.match(runtime, /keyboardTrackerAckVersion/);
assert.match(runtime, /Клавиатура подтвердила получение репорта/);
assert.match(keyboard, /trackerVersionBeforeRead == trackerVersion/);
assert.match(keyboard, /if var decodedReport = self\.trackerReport \{\s*self\.selectedCategory = "tracker"/,
  "a newly received native report must open its keyboard tab without an app refresh");
assert.match(broadcast, /ocrStartedAtMs/);
assert.match(broadcast, /ocrSamplingIntervalMs/);
assert.match(broadcast, /parserCompletedAtMs/);
assert.match(broadcast, /appGroupWriteDurationMs/);
assert.match(broadcast, /gtiTrackerPerformanceEvents/);
assert.match(keyboard, /keyboardReceivedAtMs/);
assert.match(keyboard, /keyboardDisplayedAtMs/);
assert.match(nativePlugin, /"performanceEvents": defaults\.array/);
assert.match(runtime, /Core\.trackerPerformanceMetrics/);
assert.match(keyboard, /details\.numberOfLines = 0/);
assert.match(keyboard, /return ""\s*\n\s*\}/);
assert.match(keyboard, /"text": text/);
assert.match(keyboard, /"id": String\(numericID\), "nickname": nickname, "text": text/);
assert.ok(keyboard.includes('details.text = "[🟢 НЕОТВЕЧЕННЫЙ РЕПОРТ]\\n\\(nickname) · ID: \\(playerID)\\n\\(reportText)"'));
assert.match(broadcast, /reportIdentity\(id: id, nickname: nickname\)/);
assert.match(broadcast, /(.+)\\\\\]\\\\s\*\$/);
assert.doesNotMatch(broadcast, /\.\{1,500\}/);
assert.match(core, /function normalizeNickname/);
assert.match(nativePlugin, /normalizedNickname = nickname\.precomposedStringWithCompatibilityMapping/);

console.log("Chat Tracker App Group source contract passed.");
