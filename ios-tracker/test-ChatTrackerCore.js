"use strict";
const assert = require("node:assert/strict");
const core = require("./ChatTrackerCore");



// /getinfo must be positively recognized for the same player before any answer is inserted.
const noResponse = core.classifyGetInfoPunishment({
  reportId: "625", responseId: "", responseDetected: false, confidence: 0.99
});
assert.equal(noResponse.status, "waiting", "no visible /getinfo response must wait");
assert.equal(noResponse.reason, "response-not-detected");
assert.equal(core.buildGetInfoAnswerCommand("625", noResponse), "", "waiting inserts nothing");

const wrongId = core.classifyGetInfoPunishment({
  reportId: "625", responseId: "626", responseDetected: true,
  responseConfidence: 0.99, redDetected: false
});
assert.equal(wrongId.status, "waiting", "response for another player ID must wait");
assert.equal(core.buildGetInfoAnswerCommand("625", wrongId), "", "mismatched ID inserts nothing");

const redPunishment = core.classifyGetInfoPunishment({
  reportId: "625", responseId: "625", responseDetected: true,
  responseConfidence: 0.99, redFraction: 0.22, redText: "Jail   30   minutes",
  redTextConfidence: 0.91
});
assert.equal(redPunishment.status, "punishment", "recognized red text is the punishment");
assert.equal(core.buildGetInfoAnswerCommand("625", redPunishment),
  "/ans 625 Приветствую, у вас Jail 30 minutes");

const noRedPunishment = core.classifyGetInfoPunishment({
  reportId: "625", responseId: "625", responseDetected: true,
  responseConfidence: 0.99, redFraction: 0.001
});
assert.equal(noRedPunishment.status, "none", "only a positively recognized matching response without red means no punishment");
assert.equal(core.buildGetInfoAnswerCommand("625", noRedPunishment),
  "/ans 625 Приветствую, наказаний у вас нет");

const lowConfidence = core.classifyGetInfoPunishment({
  reportId: "625", responseId: "625", responseDetected: true,
  responseConfidence: 0.2, redDetected: false
}, { confidenceThreshold: 0.5 });
assert.equal(lowConfidence.status, "waiting", "low-confidence response OCR must wait");
assert.equal(core.buildGetInfoAnswerCommand("625", lowConfidence), "", "low-confidence OCR inserts nothing");

const unreadableRed = core.classifyGetInfoPunishment({
  reportId: "627", responseId: "627", responseDetected: true,
  responseConfidence: 0.99, redDetected: true, redText: "", redTextConfidence: 0.1
});
assert.equal(unreadableRed.status, "manual", "unreadable red punishment falls back to manual completion");
assert.equal(core.buildGetInfoAnswerCommand("627", unreadableRed), "/ans 627 Приветствую, у вас ");

const redThreshold = core.classifyGetInfoPunishment({
  reportId: "628", responseId: "628", responseDetected: true,
  responseConfidence: 0.99, redFraction: 0.049
}, { minimumRedFraction: 0.05 });
assert.equal(redThreshold.status, "none", "red threshold is configurable after response confirmation");

const adminCases = [
  ["<ADM> (1) Ivan_Ivanov[425]: /jail 26 30 DM", "Выдать наказание по форме админа", "/jail 26 30 DM | I.Ivanov"],
  ["<ADM> (2) Ivan_Ivanov[425]: /mute 26 60 Flood", "Выдать наказание по форме админа", "/mute 26 60 Flood | I.Ivanov"],
  ["<ADM> (3) Ivan_Ivanov[425]: /ban 26 1440 Cheats", "Выдать наказание по форме админа", "/ban 26 1440 Cheats | I.Ivanov"],
  ["<ADM> (123) Ivan_Petrov_Sidorov[425]: /jail 26 1234567 LongReason", "Выдать наказание по форме админа", "/jail 26 1234567 LongReason | I.Petrov_Sidorov"],
  ["<ADM> (1) Ivan_Ivanov[425]: /unjail 26", "Снять наказание по форме админа", "/unjail 26"],
  ["<ADM> (1) Ivan_Ivanov[425]: /unmute 26", "Снять наказание по форме админа", "/unmute 26"],
  ["<ADM> (1) Ivan_Ivanov[425]: /unban Nikolai_Morozov", "Снять наказание по форме админа", "/unban Nikolai_Morozov"]
];
for (const [line, button, command] of adminCases) {
  const parsed = core.parseAdminActionLine(line);
  assert.ok(parsed, "valid admin command parses: " + line);
  assert.equal(parsed.buttonTitle, button);
  assert.equal(parsed.command, command);
}
assert.equal(core.adminSignature("Ivan_Ivanov"), "I.Ivanov");
assert.equal(core.adminSignature("Ivan_Petrov_Sidorov"), "I.Petrov_Sidorov",
  "multi-part surnames remain intact after the first-name initial");
const invalidAdminLines = [
  "<ADM> (1) Ivan_Ivanov[425]: /jail 30 DM",             // missing target ID
  "<ADM> (1) Ivan_Ivanov[425]: /jail 26 30 нарушение",   // Cyrillic reason
  "ordinary chat <ADM> (1) Ivan_Ivanov[425]: /jail 26 30 DM",
  "<ADM> (1) Ivan_Ivanov[425]: /unjail 26 extra",        // extra argument
  "<ADM> (1) Ivan_Ivanov[425]: /unmute",                 // incomplete
  "<ADM> (1) Ivan_Ivanov[425]: /unban Nikolai",          // missing surname
  "<ADM> (1) Ivan_Ivanov[425]: /ban 26 0 Cheats",        // invalid time
  "<ADM> (1) Ivan_Ivanov[425]: /mute 26 30",             // missing reason
  "<ADM> (1) Ivan_Ivanov[425]: /jail 26 30 DM trailing >",
  "<ADM> (1) IvanIvanov[425]: /jail 26 30 DM",           // nickname not Name_Surname
  "<ADM> (1) Ivan_Ivanov[0]: /jail 26 30 DM"
];
for (const line of invalidAdminLines) {
  assert.equal(core.parseAdminActionLine(line), null, "malformed admin line is ignored: " + line);
}

const parsed = core.parseReportText("[18:28:04] Ivan_Ivanov[523] Здравствуйте! Помогите, пожалуйста.");
assert.deepEqual(parsed, {
  time: "18:28:04", nickname: "Ivan_Ivanov", id: "523",
  text: "Здравствуйте! Помогите, пожалуйста."
}, "the game's timestamp + red nickname/ID + yellow text structure is parsed");
const parsedNoTimeColon = core.parseReportText("Ivan_Ivanov[625]: Здравствуйте, проверьте моё наказание");
assert.deepEqual(parsedNoTimeColon, {
  time: undefined, nickname: "Ivan_Ivanov", id: "625",
  text: "Здравствуйте, проверьте моё наказание"
}, "timestamp is optional and a colon after player ID is accepted");
assert.ok(core.parseReportText("Ivan_Ivanov[626]:Здравствуйте, помогите"),
  "no-space colon after ID is a valid report separator");
assert.ok(core.parseReportText("Ivan_Ivanov[626] Здравствуйте, помогите"),
  "timestamp-free lines without a colon remain accepted");
assert.ok(core.parseReportText("[18:29] Ivan_Ivanov[627]: Здравствуйте, помогите"),
  "timestamped lines with a colon remain accepted");
assert.equal(core.isPunishmentInquiry("Здравствуйте, проверьте моё наказание"), true);
assert.equal(core.isPunishmentInquiry("есть ли у меня наказание?"), true);
assert.equal(core.isPunishmentInquiry("Здравствуйте, помогите с телепортом"), false);
const ordinaryLine = core.parseReportText("[18:28] Player_Two[524] Обычное сообщение без репорта");
assert.ok(ordinaryLine, "a visible line with the required structure is parsed regardless of wording or color");
assert.equal(core.passesColorGate(0.00, 0.00), false,
  "ordinary white/other-color chat is rejected by the color gate");
assert.equal(core.passesColorGate(0.31, 0.00), false,
  "a red nickname without yellow body text is rejected");
assert.equal(core.passesColorGate(0.31, 0.22), true,
  "a structurally valid report with red nickname and yellow text passes the preliminary gate");
assert.equal(core.passesColorGate(0.08, 0.08), true,
  "the exact 8% red and 8% yellow boundaries are accepted");
assert.equal(core.passesColorGate(0.079, 0.08), false,
  "red below 8% is rejected");
assert.equal(core.passesColorGate(0.08, 0.079), false,
  "yellow below 8% is rejected");
assert.equal(core.parseReportText("[18:28:04] Player_Two[525]"), null,
  "a report line without body text is rejected");
assert.ok(core.parseReportText("Player_Two[526]: обычная реплика"),
  "colon-based report lines without timestamps are accepted structurally");
assert.equal(core.parseReportText("[18:28:04] Fake_Player[0] тест"), null,
  "zero player IDs are rejected");
assert.equal(core.parseReportText("репорт 523: помогите"), null,
  "a keyword without the game line structure is rejected");
const longReportBody = "Текст репорта ".repeat(90).trim();
assert.equal(
  core.parseReportText(`Ivan_Ivanov[523]: ${longReportBody}`).text,
  longReportBody,
  "long OCR report bodies must not be rejected or truncated at 500 characters"
);

assert.equal(core.enqueueReport([], { id: "0", nickname: "Fake_Player", text: "тест" }).added, false,
  "zero player IDs must never enter the unanswered queue");
assert.equal(core.enqueueReport([], { id: "255", nickname: "djdgsusfaksb", text: "Помогите" }).added, true,
  "arbitrary valid player nicknames must enter the queue");
assert.equal(core.enqueueReport([], { id: "256", nickname: "Player-03", text: "Помогите" }).added, true,
  "nicknames containing game separators must enter the queue");
assert.equal(core.reportHash(parsed), core.reportHash({ ...parsed, text: parsed.text.toUpperCase() }), "report hash normalizes case and punctuation");
assert.notEqual(core.reportHash(parsed), core.reportHash({ ...parsed, text: "Другая просьба" }));
assert.equal(
  core.reportHash({ id: " 523 ", nickname: "Иван_Ёж", text: "Ｐｏｍｏｇｉｔｅ！" }),
  core.reportHash({ id: "523", nickname: "ИВАН_ЕЖ", text: "pomogite" }),
  "fingerprints must use NFKC, Russian lowercase, ё-to-е and identical punctuation folding"
);

const first = { id: "523", nickname: "Ivan_Ivanov", text: "Помогите!", createdAt: 1000 };
const second = { id: "524", nickname: "Player_Two", text: "Застрял", createdAt: 2000 };

let result = core.enqueueReport([], second);
assert.equal(result.added, true);
result = core.enqueueReport(result.queue, first);
assert.equal(result.added, true);
assert.equal(core.currentUnanswered(result.queue).id, "523", "oldest report must be shown first");
let burstQueue = [];
for (let i = 1; i <= 75; i++) {
  const added = core.enqueueReport(burstQueue, { id: String(i), nickname: "Player_" + i, text: "Report " + i, createdAt: i });
  assert.equal(added.added, true, "report " + i + " must be retained in an unbounded queue");
  burstQueue = added.queue;
}
assert.equal(burstQueue.length, 75, "all 75 reports must remain in the queue");
assert.equal(core.currentUnanswered(burstQueue).id, "1", "the oldest report remains first in a large queue");

const duplicate = core.enqueueReport(result.queue, first);
assert.equal(duplicate.added, false);
assert.equal(duplicate.reason, "duplicate");

const skipped = core.skipVisibleReport(result.queue, core.reportFingerprint(first));
assert.equal(skipped.length, 2, "skip must not delete an unanswered report");
assert.equal(skipped.find(item => item.id === "523").status, "unanswered");
assert.equal(core.currentUnanswered(skipped).id, "524", "skip must reveal the next unanswered report");

const uncertain = core.confirmReportAnswer(result.queue, {
  confident: false, reportId: "523", timestamp: 3000, kind: "ans-command"
});
assert.equal(uncertain.confirmed, false, "uncertain OCR must not close a report");

const answered = core.confirmReportAnswer(result.queue, {
  confident: true, reportId: "523", playerNickname: "Ivan_Ivanov",
  timestamp: 4000, kind: "manual-confirmation"
});
assert.equal(answered.confirmed, true);
assert.equal(answered.report.status, "answered");
assert.equal(answered.report.answerEvidence, "manual-confirmation");

const badOCR = core.classifyOCRConfidence({
  nickname: "Ivan_Ivanov", id: "523", text: "Помогите",
  nicknameConfidence: 0.99, idConfidence: 0.60, textConfidence: 0.99
}, "maximum");
assert.equal(badOCR.accepted, false);

let stats = core.createDailyStats(new Date(2026, 11, 16, 10).getTime());
stats = core.updateDailyStats(stats, "detected", new Date(2026, 11, 16, 10).getTime());
assert.equal(stats.detected, 1);
stats = core.updateDailyStats(stats, "answered", new Date(2026, 11, 16, 10).getTime(), { responseMs: 90000 });
assert.equal(stats.answered, 1);
assert.equal(stats.averageResponseMs, 90000, "average response time must be calculated from confirmed answers");
stats = core.updateDailyStats(stats, "answered", new Date(2026, 11, 16, 10).getTime(), { responseMs: 30000 });
assert.equal(stats.answered, 2);
assert.equal(stats.averageResponseMs, 60000, "average response time must be weighted across all confirmed responses");

const history = core.upsertSevenDayHistory([], stats, new Date(2026, 11, 16, 10).getTime());
assert.equal(history.length, 7);
assert.equal(history[6].answered, 2);
const nextDay = core.updateDailyStats(stats, "detected", new Date(2026, 11, 17, 0, 1).getTime());
assert.equal(nextDay.detected, 1, "daily counters reset at local midnight");
assert.equal(nextDay.answered, 0, "previous-day answers must not carry over");
assert.equal(nextDay.averageResponseMs, null, "average response time resets at local midnight");

const previousTZ = process.env.TZ;
process.env.TZ = "Europe/Berlin";
const dstNow = new Date(2026, 2, 31, 12).getTime();
const dstHistory = core.upsertSevenDayHistory([], core.createDailyStats(dstNow), dstNow);
assert.deepEqual(
  dstHistory.slice(-3).map(day => day.date),
  ["2026-03-29", "2026-03-30", "2026-03-31"],
  "seven-day history must not skip a local day across the spring DST change"
);
if (previousTZ === undefined) delete process.env.TZ;
else process.env.TZ = previousTZ;


for (const [line, , expected] of adminCases) {
  let state = core.createAdminActionState(core.parseAdminActionLine(line));
  assert.equal(state.approvalState, "pending");
  assert.equal(state.stage, "approval");
  let decision = core.decideAdminAction(state, true);
  assert.equal(decision.insert, "", "approval itself does not insert a command");
  state = decision.state;
  assert.equal(state.stage, "step1");
  let action = core.pressApprovedAdminAction(state);
  assert.equal(action.insert, expected, "first approved press inserts the parsed admin form");
  state = action.state;
  assert.equal(state.stage, "step2");
  action = core.pressApprovedAdminAction(state);
  assert.equal(action.insert, "/a [ATOOLS]: +", "second press inserts configured follow-up");
  state = action.state;
  assert.equal(state.stage, "closed");
  assert.equal(core.pressApprovedAdminAction(state).insert, "", "closed form cannot insert again");
}
for (const [line] of adminCases) {
  const state = core.createAdminActionState(core.parseAdminActionLine(line));
  const rejected = core.decideAdminAction(state, false);
  assert.equal(rejected.state, null, "refusal removes the form");
  assert.equal(rejected.insert, "", "refusal inserts nothing");
}
let customState = core.createAdminActionState(core.parseAdminActionLine(adminCases[0][0]));
customState = core.decideAdminAction(customState, true).state;
customState = core.pressApprovedAdminAction(customState).state;
assert.equal(core.pressApprovedAdminAction(customState, { followup: "/a [CUSTOM]: +" }).insert, "/a [CUSTOM]: +",
  "follow-up text is supplied by the templates configuration");

console.log("Chat Tracker core tests passed.");
