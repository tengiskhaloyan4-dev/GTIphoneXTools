"use strict";
const assert = require("node:assert/strict");
const core = require("./ChatTrackerCore");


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
const ordinaryLine = core.parseReportText("[18:28] Player_Two[524] Обычное сообщение без репорта");
assert.ok(ordinaryLine, "ordinary message can match text structure but still needs color evidence");
assert.equal(core.passesColorGate(0.00, 0.00), false,
  "ordinary white/other-color chat is rejected by the color gate");
assert.equal(core.passesColorGate(0.31, 0.00), false,
  "a red nickname without yellow body text is rejected");
assert.equal(core.passesColorGate(0.31, 0.22), true,
  "a structurally valid report with red nickname and yellow text passes the preliminary gate");
assert.equal(core.parseReportText("[18:28:04] Player_Two[525]"), null,
  "a report line without body text is rejected");
assert.equal(core.parseReportText("Player_Two[526]: обычная реплика"), null,
  "colon-based generic chat is rejected");
assert.equal(core.parseReportText("[18:28:04] Fake_Player[0] тест"), null,
  "zero player IDs are rejected");
assert.equal(core.parseReportText("репорт 523: помогите"), null,
  "a keyword without the game line structure is rejected");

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


const punishmentQuestions = [
  "Ivan_Ivanov[625]: есть ли у меня наказание?",
  "какое у меня наказание сейчас?",
  "у меня есть мут?",
  "у меня джайл или бан?",
  "за что я в тюрьме?",
  "сколько мне ещё сидеть?",
  "почему я в мьюте?",
  "есть ли на мне наказание?",
  "когда меня размутят?",
  "бан у меня ещё действует?"
];
for (const question of punishmentQuestions) assert.equal(core.isPunishmentQuestion(question), true, "punishment question detected: " + question);
const ordinaryMessages = [
  "Привет, как дела?",
  "Помогите, я застрял на крыше.",
  "Можно телепортироваться к вам?",
  "Я оплатил донат, проверьте.",
  "Когда будет рестарт сервера?",
  "Почему не работает магазин?",
  "У меня пропала машина.",
  "Сколько стоит VIP?",
  "Дайте пожалуйста ответ по жалобе.",
  "Я сейчас выйду из игры."
];
for (const message of ordinaryMessages) assert.equal(core.isPunishmentQuestion(message), false, "ordinary message ignored: " + message);
const infoSample = "Player ID: 625\nPunishment: jail\nDuration: 30 minutes";
assert.deepEqual(core.parsePunishmentInfo(infoSample, "625"), {
  playerId: "625", hasPunishment: true, punishment: "jail", duration: "30 minutes"
});
assert.equal(core.parsePunishmentInfo("Player ID: 626\nPunishment: mute\nDuration: 10 minutes", "625"), null,
  "info for another player must never be attached");
assert.deepEqual(core.parsePunishmentInfo("ID: 625\nNo punishments", "625"), {
  playerId: "625", hasPunishment: false, punishment: "", duration: ""
});
assert.equal(core.parsePunishmentInfo("Player ID: 625\nPunishment: jail", "625"), null,
  "missing duration is not guessed");
let lookup = core.createPunishmentLookupState({ id: "625", nickname: "Ivan_Ivanov", text: "есть ли у меня наказание?" });
let pressed = core.pressPunishmentLookup(lookup);
assert.equal(pressed.insert, "/getinfo 625", "step 1 inserts getinfo");
lookup = pressed.state;
pressed = core.pressPunishmentLookup(lookup);
assert.equal(pressed.insert, "", "step 2 without /getinfo result inserts nothing");
assert.equal(pressed.label, "Жду ответ /getinfo");
lookup = core.applyPunishmentInfo(lookup, core.parsePunishmentInfo(infoSample, "625"));
pressed = core.pressPunishmentLookup(lookup);
assert.equal(pressed.insert, "/ans 625 Приветствую, у вас jail на 30 minutes", "step 2 inserts only verified punishment answer");
let noPunishment = core.createPunishmentLookupState({ id: "625", nickname: "Ivan_Ivanov", text: "есть ли наказание?" });
noPunishment = core.applyPunishmentInfo({ ...noPunishment, stage: "waiting" }, core.parsePunishmentInfo("ID: 625\nNo punishments", "625"));
assert.equal(core.pressPunishmentLookup(noPunishment).insert, "/ans 625 Приветствую, наказаний у вас нет");

const lookupA = core.createPunishmentLookupState({ id: "625", nickname: "Ivan_Ivanov", text: "есть ли у меня мут?" });
const lookupB = core.createPunishmentLookupState({ id: "626", nickname: "Petr_Petrov", text: "какое у меня наказание?" });
const lookupAAfterStep1 = core.pressPunishmentLookup(lookupA).state;
assert.equal(lookupAAfterStep1.stage, "waiting");
assert.equal(lookupB.stage, "step1", "another player keeps an independent step-1 state");
assert.equal(core.pressPunishmentLookup(lookupB).insert, "/getinfo 626", "second player uses their own ID");
assert.equal(core.pressPunishmentLookup(lookupAAfterStep1).insert, "", "first player still waits for their own /getinfo block");

console.log("Chat Tracker core tests passed.");
