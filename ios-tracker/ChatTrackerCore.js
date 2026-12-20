/* GTIphoneXTools Chat Tracker core state.
 * Pure logic shared by the app integration and automated Node tests.
 * Does not send game chat messages; /ans is always inserted for manual sending.
 */
"use strict";

// Game chat format: [HH:MM[:SS]] Nickname[ID] Text. Color validation is
// mandatory in the ReplayKit OCR path; this text-only helper is used for
// deterministic structure tests and never authorizes a live report by itself.
const GAME_REPORT_LINE_PATTERN = /^\s*(?:\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+)?([\p{L}\p{N}_.-]{1,32})\[(\d{1,12})\]\s*:?\s+(.{1,500}?)\s*$/u;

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

function isPunishmentInquiry(text) {
  const normalized = normalizeText(text);
  return /(?:проверь(?:те)?\s+мое\s+наказан|есть\s+ли\s+у\s+меня\s+наказан)/u.test(normalized);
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
  const fingerprint = [admLevel, adminNickname.toLowerCase(), adminID, command].join("|");
  return {
    admLevel, adminNickname, adminID, commandName, command, fingerprint,
    buttonTitle: ["jail", "mute", "ban"].includes(commandName)
      ? "Выдать наказание по форме админа"
      : "Снять наказание по форме админа"
  };
}

const ADMIN_ACTION_TEMPLATES = Object.freeze({ followup: "/a [ATOOLS]: +" });
function createAdminActionState(parsed) {
  if (!parsed || !parsed.command || !parsed.fingerprint) return null;
  return { ...parsed, approvalState: "pending", stage: "approval" };
}
function decideAdminAction(state, approve) {
  if (!state || state.approvalState !== "pending") return { state: null, insert: "" };
  if (!approve) return { state: null, insert: "" };
  return { state: { ...state, approvalState: "approved", stage: "step1" }, insert: "" };
}
function pressApprovedAdminAction(state, templates = ADMIN_ACTION_TEMPLATES) {
  if (!state || state.approvalState !== "approved") return { state, insert: "" };
  if (state.stage === "step1") return { state: { ...state, stage: "step2" }, insert: state.command };
  if (state.stage === "step2") return { state: { ...state, stage: "closed" }, insert: String(templates.followup || ADMIN_ACTION_TEMPLATES.followup) };
  return { state, insert: "" };
}


function classifyGetInfoPunishment(input, settings = {}) {
  const minimumRedFraction = Number(settings.minimumRedFraction ?? 0.06);
  const confidenceThreshold = Number(settings.confidenceThreshold ?? 0.45);
  const reportId = String(input?.reportId || "");
  const responseId = String(input?.responseId || "");
  const responseDetected = input?.responseDetected === true;
  const responseConfidence = Number(input?.responseConfidence ?? input?.confidence ?? 0);

  // Absence of a confirmed OCR response is never evidence that the player has no punishment.
  if (!responseDetected) {
    return { status: "waiting", punishment: "", reason: "response-not-detected" };
  }
  if (!reportId || !responseId || reportId !== responseId) {
    return { status: "waiting", punishment: "", reason: "id-mismatch" };
  }
  if (!Number.isFinite(responseConfidence) || responseConfidence < confidenceThreshold) {
    return { status: "waiting", punishment: "", reason: "response-ocr-low-confidence" };
  }

  const redFraction = Number(input?.redFraction ?? 0);
  const redDetected = input?.redDetected === true ||
    (Number.isFinite(redFraction) && redFraction >= minimumRedFraction);
  if (!redDetected) {
    return { status: "none", punishment: "", reason: "confirmed-response-without-red-text" };
  }

  const text = String(input?.redText || "").replace(/\\s+/g, " ").trim();
  const redTextConfidence = Number(input?.redTextConfidence ?? input?.confidence ?? 0);
  if (!text || !Number.isFinite(redTextConfidence) || redTextConfidence < confidenceThreshold) {
    return { status: "manual", punishment: "", reason: "red-text-unreadable" };
  }
  return { status: "punishment", punishment: text, reason: "red-text-recognized" };
}
function buildGetInfoAnswerCommand(id, result) {
  const safeID = String(id || "");
  if (!/^\\d{1,12}$/.test(safeID) || Number(safeID) <= 0) return "";
  if (result?.status === "none") return `/ans ${safeID} Приветствую, наказаний у вас нет`;
  if (result?.status === "punishment" && String(result.punishment || "").trim()) {
    return `/ans ${safeID} Приветствую, у вас ${String(result.punishment).replace(/\\s+/g, " ").trim()}`;
  }
  if (result?.status === "manual") return `/ans ${safeID} Приветствую, у вас `;
  return "";
}

if (typeof window !== "undefined") window.ChatTrackerCore = {
  parseReportText, parseReportTexts, isPunishmentInquiry, normalizeText, reportFingerprint, reportHash, createReportQueue, enqueueReport, adminSignature, parseAdminActionLine, createAdminActionState, decideAdminAction, pressApprovedAdminAction, ADMIN_ACTION_TEMPLATES,
  currentUnanswered, skipVisibleReport, confirmReportAnswer,
  localDayKey, createDailyStats, updateDailyStats, upsertSevenDayHistory,
  classifyOCRConfidence, TRACKER_COLOR_THRESHOLDS, passesColorGate, classifyGetInfoPunishment, buildGetInfoAnswerCommand
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    parseReportText, parseReportTexts, isPunishmentInquiry, normalizeText, reportFingerprint, reportHash, createReportQueue, enqueueReport, adminSignature, parseAdminActionLine, createAdminActionState, decideAdminAction, pressApprovedAdminAction, ADMIN_ACTION_TEMPLATES,
    currentUnanswered, skipVisibleReport, confirmReportAnswer,
    localDayKey, createDailyStats, updateDailyStats, upsertSevenDayHistory,
    classifyOCRConfidence, TRACKER_COLOR_THRESHOLDS, passesColorGate, classifyGetInfoPunishment, buildGetInfoAnswerCommand
  };
}
