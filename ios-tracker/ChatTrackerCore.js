/* GTIphoneXTools Chat Tracker core state.
 * Pure logic shared by the app integration and automated Node tests.
 * Does not send game chat messages; /ans is always inserted for manual sending.
 */
"use strict";

// Game chat format: [HH:MM[:SS]] Nickname[ID] Text. Color validation is
// mandatory in the ReplayKit OCR path; this text-only helper is used for
// deterministic structure tests and never authorizes a live report by itself.
const GAME_REPORT_LINE_PATTERN = /^\s*\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+([\p{L}\p{N}_.-]{1,32})\[(\d{1,12})\]\s+(.{1,500}?)\s*$/u;

function parseReportTexts(text) {
  const lines = String(text || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const found = [];
  for (const line of lines) {
    const match = line.match(GAME_REPORT_LINE_PATTERN);
    if (!match) continue;
    const report = { time: match[1], nickname: match[2], id: match[3], text: match[4].trim() };
    if (Number(report.id) > 0 && report.text) found.push(report);
  }
  const unique = new Map();
  for (const report of found) {
    const fingerprint = [report.id, normalizeText(report.nickname), normalizeText(report.text)].join("|");
    if (!unique.has(fingerprint)) unique.set(fingerprint, report);
  }
  return [...unique.values()];
}
function parseReportText(text) {
  return parseReportTexts(text)[0] || null;
}

const TRACKER_COLOR_THRESHOLDS = Object.freeze({
  minimumRedFraction: 0.08,
  minimumYellowFraction: 0.08
});
function passesColorGate(redFraction, yellowFraction) {
  const red = Number(redFraction), yellow = Number(yellowFraction);
  return Number.isFinite(red) && Number.isFinite(yellow) &&
    red >= TRACKER_COLOR_THRESHOLDS.minimumRedFraction &&
    yellow >= TRACKER_COLOR_THRESHOLDS.minimumYellowFraction;
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}_]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function reportHash(report) {
  const input = [
    String(report?.id || "").trim(),
    normalizeText(report?.nickname),
    normalizeText(report?.text)
  ].join("|");
  let hash = 2166136261;
  for (const byte of new TextEncoder().encode(input)) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function reportFingerprint(report) {
  return [
    String(report?.id || "").trim(),
    normalizeText(report?.nickname),
    normalizeText(report?.text)
  ].join("|");
}

function createReportQueue(reports = []) {
  const unique = new Map();
  for (const report of reports) {
    if (!report || !report.id || !report.nickname || !report.text) continue;
    const key = reportFingerprint(report);
    if (!unique.has(key)) unique.set(key, { ...report, status: report.status || "unanswered" });
  }
  return [...unique.values()].sort((a, b) => Number(Boolean(a.skippedAt)) - Number(Boolean(b.skippedAt)) || Number(a.createdAt) - Number(b.createdAt));
}

function enqueueReport(queue, report) {
  if (!report || !/^\d{1,12}$/.test(String(report.id || "")) || Number(report.id) <= 0) {
    return { queue: createReportQueue(queue), added: false, reason: "invalid-id" };
  }
  if (!report.nickname || !/^[\p{L}\p{N}_.-]{1,32}$/u.test(String(report.nickname))) {
    return { queue: createReportQueue(queue), added: false, reason: "uncertain-nickname" };
  }
  if (!String(report.text || "").trim()) {
    return { queue: createReportQueue(queue), added: false, reason: "empty-text" };
  }
  const normalized = createReportQueue(queue);
  const fingerprint = reportFingerprint(report);
  if (normalized.some(item => reportFingerprint(item) === fingerprint)) {
    return { queue: normalized, added: false, reason: "duplicate" };
  }
  normalized.push({ ...report, status: "unanswered", createdAt: Number(report.createdAt) || Date.now() });
  normalized.sort((a, b) => Number(Boolean(a.skippedAt)) - Number(Boolean(b.skippedAt)) || Number(a.createdAt) - Number(b.createdAt));
  return { queue: normalized, added: true, reason: "added" };
}

function currentUnanswered(queue) {
  return createReportQueue(queue).find(report => report.status === "unanswered") || null;
}

// ❌ only moves the visible cursor. The report remains unanswered and is not deleted.
function skipVisibleReport(queue, reportFingerprintToSkip) {
  const normalized = createReportQueue(queue);
  const first = normalized.find(item => item.status === "unanswered");
  if (!first) return normalized;
  if (reportFingerprintToSkip && reportFingerprint(first) !== reportFingerprintToSkip) return normalized;
  return normalized.map(item => item === first ? { ...item, skippedAt: Date.now() } : item)
    .sort((a, b) => {
      const aSkipped = a.skippedAt ? 1 : 0;
      const bSkipped = b.skippedAt ? 1 : 0;
      return aSkipped - bSkipped || Number(a.createdAt) - Number(b.createdAt);
    });
}

// A report is completed only after observing a matching /ans ID or a post-report
// admin message addressed to the same player. Callers must provide verified OCR fields.
function confirmReportAnswer(queue, evidence) {
  const normalized = createReportQueue(queue);
  if (!evidence || evidence.confident !== true) return { queue: normalized, confirmed: false, reason: "uncertain-evidence" };
  const id = String(evidence.reportId || "");
  const targetNick = normalizeText(evidence.playerNickname);
  const index = normalized.findIndex(item =>
    item.status === "unanswered" &&
    (id ? String(item.id) === id : normalizeText(item.nickname) === targetNick) &&
    (!targetNick || normalizeText(item.nickname) === targetNick) &&
    Number(evidence.timestamp) >= Number(item.createdAt)
  );
  if (index < 0) return { queue: normalized, confirmed: false, reason: "no-matching-report" };
  normalized[index] = {
    ...normalized[index],
    status: "answered",
    answeredAt: Number(evidence.timestamp),
    answerEvidence: evidence.kind === "manual-confirmation" ? "manual-confirmation" : evidence.kind === "ans-command" ? "ans-command" : "admin-message"
  };
  return { queue: normalized, confirmed: true, report: normalized[index] };
}

function localDayKey(timestamp) {
  const date = new Date(timestamp);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function createDailyStats(now = Date.now()) {
  return {
    date: localDayKey(now), detected: 0, answered: 0, unanswered: 0,
    responseTimeTotalMs: 0, responseCount: 0, averageResponseMs: null, updatedAt: now
  };
}

function updateDailyStats(stats, event, now = Date.now(), details = {}) {
  const next = { ...createDailyStats(now), ...(stats || {}) };
  const today = localDayKey(now);
  if (next.date !== today) Object.assign(next, createDailyStats(now));
  if (event === "detected") next.detected += 1;
  if (event === "answered") {
    next.answered += 1;
    const responseMs = Number(details.responseMs);
    if (Number.isFinite(responseMs) && responseMs >= 0) {
      next.responseTimeTotalMs = (Number(next.responseTimeTotalMs) || 0) + responseMs;
      next.responseCount = (Number(next.responseCount) || 0) + 1;
      next.averageResponseMs = Math.round(next.responseTimeTotalMs / next.responseCount);
    }
  }
  if (event === "unanswered") next.unanswered += 1;
  next.updatedAt = now;
  return next;
}

function upsertSevenDayHistory(history = [], dailyStats, now = Date.now()) {
  const byDate = new Map((Array.isArray(history) ? history : []).map(item => [item.date, item]));
  if (dailyStats?.date) byDate.set(dailyStats.date, { ...dailyStats });
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const result = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(start);
    date.setDate(start.getDate() - offset);
    const key = localDayKey(date.getTime());
    result.push(byDate.get(key) || { date: key, detected: 0, answered: 0, unanswered: 0 });
  }
  return result;
}

function classifyOCRConfidence(fields, sensitivity = "high") {
  const thresholds = { normal: 0.45, high: 0.55, maximum: 0.70 };
  const threshold = thresholds[sensitivity] || thresholds.high;
  const values = [fields?.nicknameConfidence, fields?.idConfidence, fields?.textConfidence].map(Number);
  const valid = values.every(value => Number.isFinite(value) && value >= threshold);
  const hasFields = Boolean(fields?.nickname && /^\d{1,12}$/.test(String(fields?.id || "")) && String(fields?.text || "").trim());
  return { accepted: valid && hasFields, threshold, reason: !hasFields ? "missing-fields" : valid ? "accepted" : "low-confidence" };
}


function adminSignature(nickname) {
  const parts = String(nickname || "").split("_");
  if (parts.length < 2 || parts.some(part => !/^[A-Za-z][A-Za-z0-9]*$/.test(part))) return null;
  return parts[0][0].toUpperCase() + "." + parts.slice(1).join("_");
}
function parseAdminActionLine(input) {
  const line = String(input || "");
  const match = line.match(/^<ADM>\s+\((\d+)\)\s+([A-Za-z][A-Za-z0-9]*(?:_[A-Za-z][A-Za-z0-9]*)+)\[(\d{1,12})\]:\s+\/(jail|mute|ban|unjail|unmute|unban)(?:\s+(.+))?\s*$/);
  if (!match) return null;
  const admLevel = Number(match[1]), adminNickname = match[2], adminID = match[3];
  const commandName = match[4].toLowerCase(), args = String(match[5] || "").trim();
  if (!Number.isInteger(admLevel) || admLevel < 0 || Number(adminID) <= 0) return null;
  const signature = adminSignature(adminNickname);
  if (!signature) return null;
  let command;
  if (["jail", "mute", "ban"].includes(commandName)) {
    const parts = args.match(/^(\d{1,12})\s+(\d+)\s+(.+)$/);
    if (!parts || Number(parts[1]) <= 0 || Number(parts[2]) <= 0) return null;
    const reason = parts[3].trim();
    if (!/^[A-Za-z][A-Za-z0-9 ,.!?'_-]*$/.test(reason)) return null;
    command = `/${commandName} ${parts[1]} ${parts[2]} ${reason} | ${signature}`;
  } else if (["unjail", "unmute"].includes(commandName)) {
    if (!/^\d{1,12}$/.test(args) || Number(args) <= 0) return null;
    command = `/${commandName} ${args}`;
  } else {
    if (!/^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z][A-Za-z0-9]*)+$/.test(args)) return null;
    command = `/unban ${args}`;
  }
  return {
    admLevel, adminNickname, adminID, commandName, command,
    buttonTitle: ["jail", "mute", "ban"].includes(commandName)
      ? "Выдать наказание по форме админа"
      : "Снять наказание по форме админа"
  };
}


const PUNISHMENT_QUESTION_PATTERNS = [
  /(?:есть ли|имеется ли).{0,35}(?:наказан|мут|mute|джайл|jail|бан|ban)/i,
  /(?:какое|какой|какая|какие).{0,30}(?:наказан|мут|mute|джайл|jail|бан|ban)/i,
  /(?:у меня|на мне).{0,30}(?:наказан|мут|mute|джайл|jail|бан|ban)/i,
  /(?:за что).{0,35}(?:в тюрьме|в jail|в джайле|в муте|в мьюте|в бане)/i,
  /(?:сколько).{0,30}(?:ещ[её]|мне|надо|нужно)?.{0,20}(?:сидеть|осталось|остался|осталась)/i,
  /(?:почему).{0,30}(?:в муте|в мьюте|в бане|в джайле|в jail|в тюрьме)/i,
  /(?:наказан|мут|mute|джайл|jail|бан|ban).{0,30}(?:у меня|на мне|мне)/i,
  /(?:когда).{0,30}(?:размут|выйду|выпустят|закончится).{0,20}(?:мут|джайл|бан|наказан)?/i
];
function isPunishmentQuestion(input) {
  const value = normalizeText(input);
  if (!value || (!/[?？]/u.test(String(input)) && !/(?:ли|какое|какой|какая|почему|сколько|за что|когда)\b/u.test(value))) return false;
  return PUNISHMENT_QUESTION_PATTERNS.some(pattern => pattern.test(value));
}
// Placeholder parser: update these patterns after receiving a real /getinfo OCR sample.
// A matching player ID is mandatory; data for another player is never accepted.
function parsePunishmentInfo(input, expectedId) {
  const text = String(input || "");
  const id = String(expectedId || "");
  if (!/^\d{1,12}$/.test(id) || Number(id) <= 0) return null;
  const idPatterns = [
    new RegExp("(?:player\\s*id|игрок\\s*id|id\\s*игрока|id)\\s*[:#=]?\\s*" + id + "\\b", "i"),
    new RegExp("(?:игрок|player)[^\\n]{0,80}\\[" + id + "\\]", "i")
  ];
  if (!idPatterns.some(pattern => pattern.test(text))) return null;
  if (/(?:наказаний\s+нет|нет\s+наказани[йя]|no\s+punishments|punishment\s*:\s*none)/i.test(text)) {
    return { playerId: id, hasPunishment: false, punishment: "", duration: "" };
  }
  const punishment = text.match(/(?:наказание|punishment|тип наказания|тип)\s*[:：]\s*(jail|mute|ban|джайл|мут|бан|[a-zа-я_-]+)/i);
  const duration = text.match(/(?:срок|время|duration|time left|осталось)\s*[:：]\s*([^\r\n,;]+)/i);
  if (!punishment || !duration || !punishment[1].trim() || !duration[1].trim()) return null;
  return { playerId: id, hasPunishment: true, punishment: punishment[1].trim().toLowerCase(), duration: duration[1].trim() };
}
function createPunishmentLookupState(report) {
  return { id: String(report.id), nickname: String(report.nickname || ""), fingerprint: reportFingerprint(report), stage: "step1", result: null };
}
function pressPunishmentLookup(state) {
  if (!state) return { state, insert: "", label: "Нет данных игрока" };
  if (state.stage === "step1") return { state: { ...state, stage: "waiting" }, insert: "/getinfo " + state.id, label: "Жду ответ /getinfo" };
  if (state.stage !== "ready" || !state.result) return { state, insert: "", label: "Жду ответ /getinfo" };
  const message = state.result.hasPunishment
    ? "Приветствую, у вас " + state.result.punishment + " на " + state.result.duration
    : "Приветствую, наказаний у вас нет";
  return { state: { ...state, stage: "done" }, insert: "/ans " + state.id + " " + message, label: "Ответить игроку" };
}
function applyPunishmentInfo(state, info) {
  if (!state || state.stage !== "waiting" || !info || String(info.playerId) !== String(state.id)) return state;
  return { ...state, stage: "ready", result: info };
}

if (typeof window !== "undefined") window.ChatTrackerCore = {
  parseReportText, parseReportTexts, normalizeText, reportFingerprint, reportHash, createReportQueue, enqueueReport, adminSignature, parseAdminActionLine, isPunishmentQuestion, parsePunishmentInfo, createPunishmentLookupState, pressPunishmentLookup, applyPunishmentInfo,
  currentUnanswered, skipVisibleReport, confirmReportAnswer,
  localDayKey, createDailyStats, updateDailyStats, upsertSevenDayHistory,
  classifyOCRConfidence, TRACKER_COLOR_THRESHOLDS, passesColorGate
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    parseReportText, parseReportTexts, normalizeText, reportFingerprint, reportHash, createReportQueue, enqueueReport, adminSignature, parseAdminActionLine, isPunishmentQuestion, parsePunishmentInfo, createPunishmentLookupState, pressPunishmentLookup, applyPunishmentInfo,
    currentUnanswered, skipVisibleReport, confirmReportAnswer,
    localDayKey, createDailyStats, updateDailyStats, upsertSevenDayHistory,
    classifyOCRConfidence, TRACKER_COLOR_THRESHOLDS, passesColorGate
  };
}
