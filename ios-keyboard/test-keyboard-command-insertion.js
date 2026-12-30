"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "KeyboardViewController.swift"), "utf8");
const broadcastSource = fs.readFileSync(path.join(__dirname, "../ios-broadcast/SampleHandler.swift"), "utf8");
const nativeSource = fs.readFileSync(path.join(__dirname, "../ios-native/SharedCommandsPlugin.swift"), "utf8");
const finishCommand = source.slice(source.indexOf("private func finishSmartCommand"), source.indexOf("@objc private func clearAllInputFromLongPress"));
assert.match(finishCommand, /smartCommand\?\["command"\]/, "command-key templates must also be inserted after smart fields are completed");
assert.match(finishCommand, /smartCommand\?\["text"\]/, "text-key templates must also be inserted after smart fields are completed");

assert.match(source, /let template = \(item\["template"\] as\? String\)[\s\S]*?\?\? \(item\["command"\] as\? String\)[\s\S]*?\?\? \(item\["text"\] as\? String\)/,
  "buttons must support the stored template, command and text keys");
assert.match(source, /else if let value = quickValues\[quickKey\], !value\.isEmpty/,
  "saved ID and Time values must be reused when a command button is pressed");
assert.match(source, /quickValues\[normalizedKey\] = value/,
  "values entered in the guided command flow must persist in ID/Time fields");
assert.match(source, /activeQuickField = ""\s+smartCommand = nil/,
  "after insertion, the field focus must close without clearing the values");
assert.match(source, /if \["admin", "punishment", "famwar"\]\.contains\(selectedCategory\)/,
  "ID and Time fields remain available in their existing categories");
assert.match(source, /rootStack\.addArrangedSubview\(buildQuickFieldsRow\(\)\)/,
  "ID and Time fields stay fixed outside the scrollable command list");
assert.match(source, /keyboardHeight = 225/,
  "the overall keyboard height must remain unchanged");
assert.match(source, /empty\.heightAnchor\.constraint\(equalToConstant: 34\)/,
  "the no-active-report banner has a slightly larger readable area");
const reviewAction = source.slice(source.indexOf("private func setTrackerReviewing"), source.indexOf("private func updateAdminActionQueue"));
assert.match(reviewAction, /syncTrackerActiveReport/,
  "the review button must persist the active report state");
assert.match(reviewAction, /trackerSyncVersion/,
  "the keyboard must receive a version change after review approval");
assert.match(reviewAction, /scheduleTrackerKeyboardRefresh/,
  "the review button must refresh its visible state");
assert.ok(source.includes('details.text = "\\(reviewState)\\n'),
  "the report card must visibly show review approval");

const adminDecisionStart = source.indexOf("private func decideAdminAction");
const adminDecisionEnd = source.indexOf("private func pressApprovedAdminAction", adminDecisionStart);
assert.ok(adminDecisionStart >= 0 && adminDecisionEnd > adminDecisionStart, "Admin approval handler must exist");
const adminDecision = source.slice(adminDecisionStart, adminDecisionEnd);
assert.ok(adminDecision.includes('queue[index]["stage"] = "step2"') && adminDecision.includes("textDocumentProxy.insertText(command)"),
  "The first approval tap must immediately insert the admin form command and move to follow-up stage");
assert.ok(adminDecision.includes("queue.remove(at: index)"),
  "Rejecting an admin form must close only that form");
assert.ok(!adminDecision.includes("gtiTrackerNativeQueue") && !adminDecision.includes("gtiTrackerActiveReport"),
  "Rejecting an admin form must not clear or modify the ordinary player-report queue");

const rejectBranch = adminDecision.slice(adminDecision.indexOf("} else {"));
assert.doesNotMatch(rejectBranch, /textDocumentProxy\.insertText/,
  "Rejecting an admin form must insert absolutely no text");
const followupStart = source.indexOf("private func pressApprovedAdminAction");
const followupEnd = source.indexOf("private func insertTrackerCommand", followupStart);
const followupAction = source.slice(followupStart, followupEnd);
assert.match(followupAction, /stage == "step2"[\s\S]*?insertText\(template\)/,
  "The second approval tap must insert the configured /a [ATOOLS]: + follow-up");
assert.match(followupAction, /queue\[index\]\["stage"\] = "closed"/,
  "The form must close only after the second approval tap");
assert.ok(source.includes("ОДОБРИТЬ ФОРМУ\\nАДМИНИСТРАТОРА"),
  "Punishment form approval must have its dedicated button label");
assert.ok(source.includes("ОТКАЗАТЬ В ФОРМЕ\\nАДМИНИСТРАТОРА"),
  "Punishment form rejection must have its dedicated button label");
assert.ok(source.includes("ОДОБРИТЬ СНЯТИЕ\\nНАКАЗАНИЯ ИГРОКУ"),
  "Revocation approval must have its dedicated button label");
assert.ok(source.includes("ОТКАЗАТЬ В СНЯТИИ\\nНАКАЗАНИЯ ИГРОКУ"),
  "Revocation rejection must have its dedicated button label");

const adminWatcherStart = source.indexOf('let adminActionsVersion = defaults.string(forKey: "gtiAdminActionsVersion")');
const adminWatcherEnd = source.indexOf("let videoEnabled =", adminWatcherStart);
assert.ok(adminWatcherStart >= 0 && adminWatcherEnd > adminWatcherStart,
  "Admin form App Group watcher must exist");
const adminWatcher = source.slice(adminWatcherStart, adminWatcherEnd);
assert.match(adminWatcher, /defaults\.array\(forKey: "gtiAdminActionQueue"\)/,
  "Reopening the keyboard must reload saved admin forms from App Group");
assert.match(adminWatcher, /self\.trackerAdminActions = Array\(actions\.filter/,
  "Reopened keyboard must restore non-closed admin form steps");
assert.match(source, /defaults\.set\(queue, forKey: "gtiAdminActionQueue"\)/,
  "Every admin approval/rejection step must persist its queue state");

function insert(template, values) {
  return template.replace(/\{([a-zA-Zа-яА-Я0-9_]+)(\?)?\}/g, (_, key) => {
    const lower = key.toLowerCase();
    return values[lower === "initial" ? "inicial" : lower] || "";
  }).replace(/[ \t]{2,}/g, " ").trim();
}
assert.equal(insert("/mute {ID} {Time} 2.1 ОП", {id:"512", time:"30"}),
  "/mute 512 30 2.1 ОП", "ID and Time are substituted case-insensitively");
assert.equal(insert("/ans {id} Приветствую", {id:"638"}),
  "/ans 638 Приветствую", "a command with only ID is inserted");
assert.equal(insert("/ban {id} {time}", {id:"142", time:"1440"}),
  "/ban 142 1440", "ID and Time remain available after prior command use");


assert.match(source, /private func buildBottomTypingRow\(in container: UIStackView\)[\s\S]*?guard selectedCategory != "tracker" && selectedCategory != "teleport"/,
  "the fixed 123/Space/dot/Return row must be absent in Tracker and Teleport tabs");
assert.match(source, /private func buildFixedTypingRows\(in container: UIStackView\)/,
  "letter keys must live in a fixed stack outside the command scroll view");
assert.match(source, /rootStack\.addArrangedSubview\(fixedTyping\)/,
  "fixed letter rows must be pinned directly to the keyboard root");
assert.match(source, /row\.heightAnchor\.constraint\(equalToConstant: 25\)/,
  "letter key rows must be compact enough to fit inside the 225px keyboard");
assert.match(source, /rootStack\.addArrangedSubview\(bottomTyping\)/,
  "the bottom typing row must be pinned directly to the keyboard root");
assert.match(source, /typingStack\.arrangedSubviews\.forEach/,
  "category changes must rebuild the fixed letter rows without scrolling the keyboard");
assert.ok(source.includes("title.count == 1 ? 18 : 12"),
  "default key labels must use compact sizing for the 225px keyboard");
assert.match(source, /gtiTrackerLastReportAt/,
  "the idle timer must be based on the last report timestamp shared through App Group");
assert.ok(source.includes("keyboardHeight: CGFloat = 225") || source.includes("keyboardHeight = 225"),
  "the keyboard's configured height must be 225 points");
assert.match(source, /rootStack\.topAnchor\.constraint\(equalTo: view\.topAnchor\)/,
  "the keyboard root must stay anchored at the top");
assert.match(source, /tabs\.distribution = \.fill/, "category tabs must use their content width instead of shrinking all labels into six equal cells");
assert.match(source, /button\.widthAnchor\.constraint\(equalToConstant: 106\)/, "each category tab must have a stable tappable width");
assert.doesNotMatch(source, /tabs\.widthAnchor\.constraint\(\s*equalTo: tabsScroll\.frameLayoutGuide\.widthAnchor/, "tab content must be allowed to exceed the viewport and scroll horizontally");
assert.match(source, /keyboardBodyScroll/,
  "the command body must use its dedicated scroll view");
assert.match(source, /bodyScroll\.delaysContentTouches = true/,
  "command scrolling must wait briefly to distinguish a tap from a pan");
assert.match(source, /bodyScroll\.canCancelContentTouches = true/,
  "a scrolling gesture must cancel a command button touch instead of triggering it");
assert.match(source, /bodyScroll\.alwaysBounceVertical = true/,
  "the command list must accept one-finger vertical gestures in every category");
assert.match(source, /bodyScroll\.decelerationRate = \.fast/,
  "quick flicks through a long command list must remain responsive");
assert.match(source, /latestTrackerReportPayload\(from defaults: UserDefaults\)[\s\S]*?status[\s\S]*?unanswered/,
  "the oldest pending report must remain available after a tracker restart");
const reportPayloadStart = source.indexOf("private func latestTrackerReportPayload");
const reportPayloadEnd = source.indexOf("private func updateVideoRecordingUI", reportPayloadStart);
assert.ok(reportPayloadStart >= 0 && reportPayloadEnd > reportPayloadStart,
  "the keyboard's shared tracker payload reader must exist");
assert.doesNotMatch(source.slice(reportPayloadStart, reportPayloadEnd), /createdAt[\s\S]*?startedAt/,
  "restored unanswered reports must not be filtered by the new session start time");
assert.match(source, /gtiRecordingStartRequestedAt[\s\S]*?now - recordingRequestedAt >= 45/,
  "REC must time out and report a cancelled or unconfirmed system broadcast");
assert.match(source, /recordingStatus == "recording"/,
  "the REC UI must distinguish active ReplayKit frames from a pending system confirmation");
assert.match(source, /🔴 Нет активных репортов[\s\S]*⏰ Ожидание нового обращения —/,
  "the compact idle card must use the requested Russian labels and clock icon");
assert.match(source, /trackerIdleLabel\?\.text = String\(format:/,
  "the tracker waiting banner must display an elapsed idle timer");
assert.match(broadcastSource, /defaults\.set\(capturedAt, forKey: "gtiTrackerLastReportAt"\)/,
  "a newly accepted report must update the shared last-report timestamp");

const trackerEnableStart = nativeSource.indexOf("@objc func setTrackerEnabled");
const trackerEnableEnd = nativeSource.indexOf("@objc func setVideoRecordingEnabled", trackerEnableStart);
assert.ok(trackerEnableStart >= 0 && trackerEnableEnd > trackerEnableStart, "native tracker enable handler must exist");
const trackerEnable = nativeSource.slice(trackerEnableStart, trackerEnableEnd);
assert.match(trackerEnable, /let wasEnabled = defaults\.bool\(forKey: "gtiTrackerEnabled"\)/, "native tracker enable state must be checked before changing timer state");
assert.match(trackerEnable, /if wasEnabled == enabled[\s\S]*?["]?unchanged["]?: true[\s\S]*?return/, "repeating the current enabled state must not reset the idle timer or queue");
assert.doesNotMatch(trackerEnable, /clearTrackerReportPayload/,
  "enabling or stopping Chat Tracker must preserve unanswered App Group reports");
assert.match(source, /key == "⇧" \|\| key == "⌫" \? key : \(isShifted \? key\.uppercased\(\) : key\.lowercased\(\)\)/, "letter key labels must reflect shift state");
const bodyScrollIndex = source.indexOf("rootStack.addArrangedSubview(bodyScroll)");
const quickFieldsIndex = source.indexOf("rootStack.addArrangedSubview(buildQuickFieldsRow())");
const fixedTypingIndex = source.indexOf("rootStack.addArrangedSubview(fixedTyping)");
assert.ok(bodyScrollIndex >= 0 && quickFieldsIndex > bodyScrollIndex && fixedTypingIndex > quickFieldsIndex, "ID and Time fields must sit directly above the fixed letter keyboard after command content");
console.log("Keyboard tabs, ID/Time placement, shift case, timer idempotency, command insertion and persistence checks passed.");
