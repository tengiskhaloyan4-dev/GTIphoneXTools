/* GTIphoneXTools Chat Tracker core state.
 * Pure logic shared by the app integration and automated Node tests.
 * Does not send game chat messages; /ans is always inserted for manual sending.
 */
"use strict";

function parseReportText(text) {
  const source = String(text || "");
  // Legacy synthetic tracker banner format remains supported.
  const legacy = source.match(/\[\s*🟢?\s*вы не ответили на репорт\s*\]\s*[:：-]\s*\[\s*([A-Za-zА-Яа-яЁё0-9_]{2,24})\s*\]\s*\[\s*(\d{1,12})\s*\]\s*[:：-]\s*\[\s*([^\]]{2,500})\s*\]/i);
  // Grand Mobile report feed format: Nickname[ID] : report text.
  // Parse individual OCR lines, not arbitrary ID-only text.
  const lines = source.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  let match = legacy;
  let nickname, id, body;
  if (legacy) {
    nickname = legacy[1].trim(); id = legacy[2]; body = legacy[3].trim();
  } else {
    const reportLine = /^([\\p{L}\\p{N}_]{2,24})\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：]\\s*(.{2,500})$/u;
    const headerOnly = /^([\\p{L}\\p{N}_]{2,24})\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：]?$/u;
    for (let index = 0; index < lines.length; index += 1) {
      const candidate = lines[index].match(reportLine);
      if (candidate) { nickname = candidate[1].trim(); id = candidate[2]; body = candidate[3].trim(); break; }
      // Vision OCR can split the player header and the message into two lines.
      const header = lines[index].match(headerOnly);
      const next = lines[index + 1];
      if (header && next && next.length >= 2 && !headerOnly.test(next)) {
        nickname = header[1].trim(); id = header[2]; body = next.trim(); break;
      }
    }
  }
  if (!nickname || !id || !body) return null;
  if (!nickname || !/^\d{1,12}$/.test(id) || Number(id) <= 0 || !body) return null;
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
  if (!report || !/^\d{1,12}$/.test(String(report.id || "")) || Number(report.id) <= 0) {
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
    const date = new Date(start);
    date.setDate(start.getDate() - offset);
    const key = localDayKey(date.getTime());
    result.push(byDate.get(key) || { date: key, detected: 0, answered: 0, unanswered: 0 });
  }
  return result;
}

function classifyOCRConfidence(fields, sensitivity = "high") {
  const thresholds = { normal: 0.62, high: 0.74, maximum: 0.86 };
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
