"use strict";
const assert = require("node:assert/strict");
const core = require("./ChatTrackerCore");

assert.equal(core.isSystemPrompt("Репортов нет"), true);
assert.equal(core.isNoReportStatus("Репортов нет"), true);
assert.equal(core.isNoReportStatus("Нет активных репортов"), true);
assert.equal(core.isNoReportStatus("Новый репорт"), false);
assert.equal(core.isSystemPrompt("Нет активных репортов"), true);
assert.equal(core.isSystemPrompt("Укажите ник в формате maksim[262]"), true);
assert.equal(core.parseReportText("maksim [262]"), null);

const parsed = core.parseReportText("[🟢 вы не ответили на репорт] : [Ivan_Ivanov] [523] : [Помогите!]");
assert.deepEqual(parsed, { nickname: "Ivan_Ivanov", id: "523", text: "Помогите!" });
assert.deepEqual(
  core.parseReportText("Maks_Tita[142] : помогите"),
  { nickname: "Maks_Tita", id: "142", text: "помогите" },
  "Maks_Tita[142] : помогите must be detected immediately"
);
assert.deepEqual(
  core.parseReportText("Ivan_Ivanov[512] : Помогите, пожалуйста! Меня убили без причины."),
  { nickname: "Ivan_Ivanov", id: "512", text: "Помогите, пожалуйста! Меня убили без причины." },
  "Grand Mobile report feed Nickname[ID] : text format must be detected"
);
assert.deepEqual(
  core.parseReportText("обычный текст без ID\nPlayer_Two[524] : Застрял в текстурах"),
  { nickname: "Player_Two", id: "524", text: "Застрял в текстурах" },
  "OCR frames with multiple lines must parse a report line"
);
assert.equal(
  core.parseReportText("maksim[534]\nПоставьте ник по формате"),
  null,
  "profile/settings instruction must not be mistaken for a report body"
);
assert.equal(
  core.enqueueReport([], { id: "534", nickname: "maksim", text: "Поставьте ник по формате" }).added,
  false,
  "system prompts must never enter the unanswered queue"
);
assert.deepEqual(
  core.parseReportText("Ivan_Ivanov[512]\nПомогите, я застрял!"),
  { nickname: "Ivan_Ivanov", id: "512", text: "Помогите, я застрял!" },
  "OCR may split the player header and report body into adjacent lines"
);
assert.deepEqual(
  core.parseReportText("Ivan_Ivanov[512] : …"),
  { nickname: "Ivan_Ivanov", id: "512", text: "…" },
  "a short but non-empty report body must not be discarded"
);
assert.deepEqual(
  core.parseReportTexts("Ivan_Ivanov[255]: Помогите\ndjdgsusfaksb[256]: Нужна помощь\nPlayer-03[257]: Застрял\nXy.z[258]: !"),
  [
    { nickname: "Ivan_Ivanov", id: "255", text: "Помогите" },
    { nickname: "djdgsusfaksb", id: "256", text: "Нужна помощь" },
    { nickname: "Player-03", id: "257", text: "Застрял" },
    { nickname: "Xy.z", id: "258", text: "!" }
  ],
  "all visible reports and varied nicknames must be detected in visual order"
);
assert.deepEqual(
  core.parseReportTexts("Ivan_Ivanov[255]\nПомогите\ndjdgsusfaksb[256]\nНужна помощь").map(x => x.id),
  ["255", "256"],
  "multiple OCR-split report headers must be parsed"
);

assert.equal(core.parseReportText("репорт 523: помогите"), null, "loose ID-only text must be rejected");
assert.equal(core.parseReportText("Fake_Player[0] : тестовый репорт"), null, "zero player IDs must be rejected");
assert.equal(core.enqueueReport([], { id: "0", nickname: "Fake_Player", text: "тест" }).added, false,
  "zero player IDs must never enter the unanswered queue");
assert.equal(core.enqueueReport([], { id: "255", nickname: "djdgsusfaksb", text: "Помогите" }).added, true,
  "arbitrary valid player nicknames must enter the queue");
assert.equal(core.enqueueReport([], { id: "256", nickname: "Player-03", text: "Помогите" }).added, true,
  "nicknames containing game separators must enter the queue");
assert.equal(core.reportHash(parsed), core.reportHash({ ...parsed, text: "ПОМОГИТЕ!" }), "report hash normalizes case and punctuation");
assert.notEqual(core.reportHash(parsed), core.reportHash({ ...parsed, text: "Другая просьба" }));

const first = { id: "523", nickname: "Ivan_Ivanov", text: "Помогите!", createdAt: 1000 };
const second = { id: "524", nickname: "Player_Two", text: "Застрял", createdAt: 2000 };

let result = core.enqueueReport([], second);
assert.equal(result.added, true);
result = core.enqueueReport(result.queue, first);
assert.equal(result.added, true);
assert.equal(core.currentUnanswered(result.queue).id, "523", "oldest report must be shown first");

const duplicate = core.enqueueReport(result.queue, first);
assert.equal(duplicate.added, false);
assert.equal(duplicate.reason, "duplicate", "same OCR event must not be queued twice");
assert.equal(core.enqueueReport(result.queue, { ...first, createdAt: 1015 }).added, true, "same player may submit an identical new report later");
assert.equal(core.isDuplicateReport({ ...first, createdAt: 1000 }, { ...first, createdAt: 1002 }), true);
assert.equal(core.isDuplicateReport({ ...first, createdAt: 1000 }, { ...first, createdAt: 1020 }), false);
assert.equal(core.enqueueReport([{ ...first, eventId: "stable-1" }], { ...first, eventId: "stable-1", createdAt: 9000 }).added, false);

const skipped = core.skipVisibleReport(result.queue, core.reportFingerprint(first));
assert.equal(skipped.length, 2, "skip must not delete an unanswered report");
assert.equal(skipped.find(item => item.id === "523").status, "skipped");
assert.equal(core.currentUnanswered(skipped).id, "524", "skip must reveal the next unanswered report");
assert.equal(core.currentUnanswered(skipped.filter(item => item.id === "523")), null, "a skipped report must never become active again");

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

console.log("Chat Tracker core tests passed.");
