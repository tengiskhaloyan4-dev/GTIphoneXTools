"use strict";
const assert = require("node:assert/strict");
const core = require("./ChatTrackerCore");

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
  core.parseReportText("Максим_Test-123[512]: Меня убили без причины, прошу разобраться!"),
  { nickname: "Максим_Test-123", id: "512", text: "Меня убили без причины, прошу разобраться!" },
  "the reported Grand Mobile nickname and body must survive parsing unchanged"
);
const nicknameCases = [
  ["Ivan_Ivanov", "512"],
  ["Alex.Pro", "123"],
  ["Player-777", "456"],
  ["Максим_123", "789"],
  ["Test_User99", "1001"]
];
for (const [nickname, id] of nicknameCases) {
  assert.deepEqual(
    core.parseReportText(`${nickname}[${id}]: Ник должен сохраниться полностью`),
    { nickname, id, text: "Ник должен сохраниться полностью" },
    `the full Unicode nickname ${nickname} must be preserved`
  );
}
assert.deepEqual(
  core.parseReportText("обычный текст без ID\nPlayer_Two[524] : Застрял в текстурах"),
  { nickname: "Player_Two", id: "524", text: "Застрял в текстурах" },
  "OCR frames with multiple lines must parse a report line"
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
assert.deepEqual(
  core.parseReportTexts(
    "One.Player-1[301]: Первое сообщение\nс продолжением\nTwo_2[302]\nВторой репорт\nна нескольких строках\nThree[303]: Третий\nFour[304]: Четвёртый\nFive[305]: Пятый"
  ),
  [
    { nickname: "One.Player-1", id: "301", text: "Первое сообщение\nс продолжением" },
    { nickname: "Two_2", id: "302", text: "Второй репорт\nна нескольких строках" },
    { nickname: "Three", id: "303", text: "Третий" },
    { nickname: "Four", id: "304", text: "Четвёртый" },
    { nickname: "Five", id: "305", text: "Пятый" }
  ],
  "five consecutive reports, unusual nicknames and multiline OCR bodies must retain order and text"
);
const longText = "Помогите, пожалуйста! ".repeat(55).trim();
assert.ok(longText.length > 1000);
assert.deepEqual(
  core.parseReportText(`Long.Player-9[306]: ${longText}`),
  { nickname: "Long.Player-9", id: "306", text: longText },
  "long report text must not be truncated at the parser's old 500-character limit"
);
assert.deepEqual(
  core.parseReportText(`[🟢 вы не ответили на репорт] : [Ivan_Ivanov] [307] : [${longText}]`),
  { nickname: "Ivan_Ivanov", id: "307", text: longText },
  "long legacy report text must not be truncated"
);
const multilineBody = "Первая строка\nВторая строка\nТретья строка";
const multilineReport = core.parseReportText("Максим_123[789]: Первая строка\nВторая строка\nТретья строка");
assert.deepEqual(multilineReport, { nickname: "Максим_123", id: "789", text: multilineBody });
assert.deepEqual(JSON.parse(JSON.stringify(multilineReport)), multilineReport,
  "multiline text must survive App Group JSON serialization without loss");
assert.deepEqual(
  core.parseReportTexts("One[301]: Первое\nTwo[302]: Второе").map(report => report.id),
  ["301", "302"],
  "two reports in one OCR frame must stay in oldest-to-newest order"
);
assert.deepEqual(
  core.parseReportTexts("[🟢 вы не ответили на репорт] : [One] [401] : [первый]\n[вы не ответили на репорт] : [Two] [402] : [второй]").map(report => report.id),
  ["401", "402"],
  "multiple legacy reports must be recognized in visual order"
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
assert.equal(duplicate.reason, "duplicate");
const fragment = { id: "800", nickname: "Alex.Pro", text: "Помогите", createdAt: 800 };
const complete = { ...fragment, text: "Помогите, пожалуйста! Я застрял в текстурах.", createdAt: 801 };
const firstFragment = core.enqueueReport([], fragment);
const completedFragment = core.enqueueReport(firstFragment.queue, complete);
assert.equal(completedFragment.added, false);
assert.equal(completedFragment.updated, true, "an OCR text refinement must update the original queued report");
assert.equal(completedFragment.queue.length, 1, "an OCR text refinement must not create another queue item");
assert.equal(completedFragment.queue[0].createdAt, 800, "OCR refinement must preserve original arrival order");
assert.equal(completedFragment.queue[0].text, complete.text);
const nicknameCollision = core.enqueueReport(
  core.enqueueReport([], { id: "801", nickname: "Alex.Pro", text: "first" }).queue,
  { id: "801", nickname: "Alex-Pro", text: "second" }
);
assert.equal(nicknameCollision.queue.length, 2, "distinct allowed nickname punctuation must not be normalized away");
const sameIDNickQueue = core.createReportQueue([
  { id: "802", nickname: "Alex.Pro", text: "Первое обращение", createdAt: 1 },
  { id: "802", nickname: "Alex-Pro", text: "Второе обращение", createdAt: 2 }
]);
const exactNickAnswer = core.confirmReportAnswer(sameIDNickQueue, {
  confident: true, reportId: "802", playerNickname: "Alex.Pro",
  timestamp: 3, kind: "manual-confirmation"
});
assert.equal(exactNickAnswer.queue.find(item => item.nickname === "Alex.Pro").status, "answered");
assert.equal(exactNickAnswer.queue.find(item => item.nickname === "Alex-Pro").status, "unanswered");
const appGroupRoundTrip = JSON.parse(JSON.stringify(completedFragment.queue[0]));
assert.equal(appGroupRoundTrip.nickname, "Alex.Pro", "App Group JSON round-trip must preserve original nickname spelling");
assert.equal(appGroupRoundTrip.text, complete.text, "App Group JSON round-trip must preserve complete report text");
const repeatedFrames = core.enqueueReport(
  core.enqueueReport([], first).queue,
  { ...first, createdAt: 3000 }
);
assert.equal(repeatedFrames.added, false, "repeated OCR frames must not enqueue the same report twice");

const skipped = core.skipVisibleReport(result.queue, core.reportFingerprint(first));
assert.equal(skipped.length, 2, "skip must not delete an unanswered report");
assert.equal(skipped.find(item => item.id === "523").status, "unanswered");
assert.equal(core.currentUnanswered(skipped).id, "524", "skip must reveal the next unanswered report");
const onlySkipped = core.skipVisibleReport([first], core.reportFingerprint(first));
assert.equal(onlySkipped[0].status, "unanswered", "skipping must not mark a report answered");
assert.equal(core.currentUnanswered(onlySkipped), null, "a skipped report must not immediately return as the active report");
const newAfterSkip = core.enqueueReport(onlySkipped, second).queue;
assert.equal(core.currentUnanswered(newAfterSkip).id, "524", "a later report must become active while the skipped one stays pending");
const afterRestart = core.createReportQueue(JSON.parse(JSON.stringify(skipped)));
assert.equal(core.currentUnanswered(afterRestart).id, "524", "keyboard restart must preserve the next report cursor");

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
assert.equal(core.currentUnanswered(answered.queue).id, "524", "answering must automatically advance the active report");
const restoredAnswered = core.createReportQueue(JSON.parse(JSON.stringify(answered.queue)));
assert.equal(restoredAnswered.find(item => item.id === "523").status, "answered");
assert.equal(
  core.createReportQueue([...restoredAnswered, first]).find(item => item.id === "523").status,
  "answered",
  "an answered report must remain answered when stale unanswered data is synchronized"
);

let fiveReports = [];
for (let id = 601; id <= 605; id += 1) {
  fiveReports = core.enqueueReport(fiveReports, {
    id: String(id), nickname: `Player_${id}`, text: `Report ${id}`, createdAt: id
  }).queue;
}
assert.deepEqual(fiveReports.map(report => report.id), ["601", "602", "603", "604", "605"]);
assert.equal(core.currentUnanswered(fiveReports).id, "601", "the oldest report must remain the only active report");
for (let offset = 0; offset < 5; offset += 1) {
  const expectedID = String(601 + offset);
  assert.equal(core.currentUnanswered(fiveReports).id, expectedID, "five reports must be shown strictly oldest to newest");
  fiveReports = core.confirmReportAnswer(fiveReports, {
    confident: true, reportId: expectedID, playerNickname: `Player_${expectedID}`,
    timestamp: 700 + offset, kind: "manual-confirmation"
  }).queue;
}
assert.equal(core.currentUnanswered(fiveReports), null, "all five answered reports must leave no active report");
const samePlayerReports = core.createReportQueue([
  { id: "700", nickname: "Same_Player", text: "First request", createdAt: 1 },
  { id: "700", nickname: "Same_Player", text: "A different request", createdAt: 2 }
]);
assert.equal(samePlayerReports.length, 2, "distinct requests from one player must not collapse into one report");

const badOCR = core.classifyOCRConfidence({
  nickname: "Ivan_Ivanov", id: "523", text: "Помогите",
  nicknameConfidence: 0.99, idConfidence: 0.60, textConfidence: 0.99
}, "maximum");
assert.equal(badOCR.accepted, false);

assert.deepEqual(
  core.trackerPerformanceMetrics({
    timing: {
      replayKitReceivedAtMs: 1000, ocrSamplingIntervalMs: 300, ocrStartedAtMs: 1002, ocrCompletedAtMs: 1032,
      parserStartedAtMs: 1033, parserCompletedAtMs: 1035, firstSeenAtMs: 1000,
      queuedAtMs: 1600, appGroupWriteDurationMs: 1.5, appGroupCommittedAtMs: 1602,
      keyboardReceivedAtMs: 1640, keyboardDisplayedAtMs: 1648
    }
  }),
  {
    frameToOCRMs: 2, ocrSamplingIntervalMs: 300, ocrMs: 30, ocrToParserMs: 1, parserMs: 2,
    stabilityMs: 600, parserToQueueMs: 565, appGroupWriteMs: 1.5,
    appGroupToKeyboardMs: 38, keyboardDisplayMs: 8, endToEndMs: 648
  },
  "pipeline metrics must report measured stage deltas in milliseconds"
);
assert.equal(core.trackerPerformanceMetrics({ timing: {} }).endToEndMs, null,
  "performance reporting must not invent measurements for stages without timestamps");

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
