/* GTIphoneXTools Chat Tracker core state.
 * Pure logic shared by the app integration and automated Node tests.
 * Does not send game chat messages; /ans is always inserted for manual sending.
 */
"use strict";

const DAY_MS = 24 * 60 * 60 * 1000;

function parseReportText(text) {
  const match = String(text || "").match(/\[\s*🟢?\s*вы не ответили на репорт\s*\]\s*[:：-]\s*\[\s*([A-Za-zА-Яа-яЁё0-9_]{2,24})\s*\]\s*\[\s*(\d{1,12})\s*\]\s*[:：-]\s*\[\s*([^\]]{2,500})\s*\]/i);
  if (!match) return null;
  const nickname = match[1].trim();
  const id = match[2];
  const body = match[3].trim();
  if (!nickname || !/^\d{1,12}$/.test(id) || !body) return null;
  return { nickname, id, text: body };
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
  if (!report || !/^\d{1,12}$/.test(String(report.id || ""))) {
    return { queue: createReportQueue(queue), added: false, reason: "invalid-id" };
  }
  if (!report.nickname || !/^[\p{L}\p{N}_]{2,24}$/u.test(String(report.nickname))) {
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
    const date = new Date(start.getTime() - offset * DAY_MS);
    const key = localDayKey(date.getTime());
    result.push(byDate.get(key) || { date: key, detected: 0, answered: 0, unanswered: 0 });
  }
  return result;
}

function classifyOCRConfidence(fields, sensitivity = "high") {
  const thresholds = { normal: 0.92, high: 0.96, maximum: 0.985 };
  const threshold = thresholds[sensitivity] || thresholds.high;
  const values = [fields?.nicknameConfidence, fields?.idConfidence, fields?.textConfidence].map(Number);
  const valid = values.every(value => Number.isFinite(value) && value >= threshold);
  const hasFields = Boolean(fields?.nickname && /^\d{1,12}$/.test(String(fields?.id || "")) && String(fields?.text || "").trim());
  return { accepted: valid && hasFields, threshold, reason: !hasFields ? "missing-fields" : valid ? "accepted" : "low-confidence" };
}

if (typeof window !== "undefined") window.ChatTrackerCore = {
  parseReportText, normalizeText, reportFingerprint, reportHash, createReportQueue, enqueueReport,
  currentUnanswered, skipVisibleReport, confirmReportAnswer,
  localDayKey, createDailyStats, updateDailyStats, upsertSevenDayHistory,
  classifyOCRConfidence
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    parseReportText, normalizeText, reportFingerprint, reportHash, createReportQueue, enqueueReport,
    currentUnanswered, skipVisibleReport, confirmReportAnswer,
    localDayKey, createDailyStats, updateDailyStats, upsertSevenDayHistory,
    classifyOCRConfidence
  };
}
