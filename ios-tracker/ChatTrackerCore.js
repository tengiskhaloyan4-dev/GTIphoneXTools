/* GTIphoneXTools Chat Tracker core state.
 * Pure logic shared by the app integration and automated Node tests.
 * Does not send game chat messages; /ans is always inserted for manual sending.
 */
"use strict";

// OCR can mistake a profile/settings instruction for the body of a report.
// These UI prompts must never enter the unanswered queue.
function isSystemPrompt(value) {
  const normalized = normalizeText(value);
  return /(?:поставьте|укажите|введите|напишите|выберите) ник(?:нейм)?(?: по формату| по формате| в формате| игрока)?|ник(?:нейм)?(?: по формату| по формате)|формат ника|репорт(?:ов)? нет|нет репорт(?:ов)?|активных репорт(?:ов)? нет|нет активных репорт(?:ов)?/.test(normalized);
}

function isNoReportStatus(value) {
  const normalized = normalizeText(value);
  return /(?:репорт(?:ов)? нет|нет репорт(?:ов)?|активных репорт(?:ов)? нет|нет активных репорт(?:ов)?|нет активн(?:ых|ый|ого) репорт)/.test(normalized);
}
function parseReportTexts(text) {
  const source = String(text || "");
  const legacy = source.match(/\[\s*🟢?\s*вы не ответили на репорт\s*\]\s*[:：-]\s*\[\s*([\p{L}\p{N}_.-]{1,32})\s*\]\s*\[\s*(\d{1,12})\s*\]\s*[:：-]\s*\[\s*([^\]]{1,500})\s*\]/iu);
  if (legacy) {
    const report = { nickname: legacy[1].trim(), id: legacy[2], text: legacy[3].trim() };
    return Number(report.id) > 0 && report.text && !isSystemPrompt(report.text) ? [report] : [];
  }
  const lines = source.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const fullLine = /^([\p{L}\p{N}_.-]{1,32})\s*\[\s*(\d{1,12})\s*\]\s*[:：;]\s*(.{1,500})$/u;
  const headerOnly = /^([\p{L}\p{N}_.-]{1,32})\s*\[\s*(\d{1,12})\s*\]\s*[:：;]?$/u;
  const found = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(fullLine);
    let nickname, id, body;
    if (match) {
      [, nickname, id, body] = match;
    } else {
      const header = lines[index].match(headerOnly);
      const next = lines[index + 1];
      if (!header || !next || headerOnly.test(next)) continue;
      [, nickname, id] = header;
      body = next;
      index += 1;
    }
    body = String(body || "").trim();
    if (!/^\d{1,12}$/.test(id) || Number(id) <= 0 || !body || isSystemPrompt(body)) continue;
    const report = { nickname: nickname.trim(), id, text: body };
    const fingerprint = [report.id, report.nickname.toLocaleLowerCase(), report.text.toLocaleLowerCase()].join("|");
    if (!found.some(item => item.fingerprint === fingerprint)) found.push({ ...report, fingerprint });
  }
  return found.map(({ fingerprint, ...report }) => report);
}

function parseReportText(text) {
  return parseReportTexts(text)[0] || null;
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

function reportEventKey(report) {
  const eventId = String(report?.eventId || "").trim();
  if (eventId) return "event:" + eventId;
  const createdAt = Number(report?.createdAt) || 0;
  return reportFingerprint(report) + "@" + (createdAt ? createdAt.toFixed(3) : "unknown");
}
function isDuplicateReport(a, b, windowSeconds = 3) {
  if (!a || !b) return false;
  const aEvent = String(a.eventId || "").trim(), bEvent = String(b.eventId || "").trim();
  if (aEvent && bEvent) return aEvent === bEvent;
  if (reportFingerprint(a) !== reportFingerprint(b)) return false;
  const aTime = Number(a.createdAt) || 0, bTime = Number(b.createdAt) || 0;
  if (!aTime || !bTime) return true;
  return Math.abs(aTime - bTime) <= windowSeconds;
}
function createReportQueue(reports = []) {
  const unique = [];
  for (const report of reports) {
    if (!report || !report.id || !report.nickname || !report.text || isSystemPrompt(report.text)) continue;
    if (!unique.some(item => isDuplicateReport(item, report))) unique.push({ ...report, status: report.status === "answered" ? "answered" : (report.status === "skipped" || Number(report.skippedAt) > 0 ? "skipped" : "unanswered") });
  }
  return unique.sort((a, b) => Number(Boolean(a.skippedAt)) - Number(Boolean(b.skippedAt)) || Number(a.createdAt) - Number(b.createdAt));
}
function enqueueReport(queue, report) {
  if (!report || !/^\d{1,12}$/.test(String(report.id || "")) || Number(report.id) <= 0) {
    return { queue: createReportQueue(queue), added: false, reason: "invalid-id" };
  }
  if (!report.nickname || !/^[\p{L}\p{N}_.-]{1,32}$/u.test(String(report.nickname))) {
    return { queue: createReportQueue(queue), added: false, reason: "uncertain-nickname" };
  }
  if (isSystemPrompt(report.text)) {
    return { queue: createReportQueue(queue), added: false, reason: "system-prompt" };
  }
  if (!String(report.text || "").trim()) {
    return { queue: createReportQueue(queue), added: false, reason: "empty-text" };
  }
  const normalized = createReportQueue(queue);
  if (normalized.some(item => isDuplicateReport(item, report))) return { queue: normalized, added: false, reason: "duplicate" };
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
  return normalized.map(item => item === first ? { ...item, status: "skipped", skippedAt: Date.now() } : item)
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

if (typeof window !== "undefined") window.ChatTrackerCore = {
  parseReportText, parseReportTexts, normalizeText, isSystemPrompt, isNoReportStatus, reportFingerprint, reportHash, reportEventKey, isDuplicateReport, createReportQueue, enqueueReport,
  currentUnanswered, skipVisibleReport, confirmReportAnswer,
  localDayKey, createDailyStats, updateDailyStats, upsertSevenDayHistory,
  classifyOCRConfidence
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    parseReportText, parseReportTexts, normalizeText, isSystemPrompt, isNoReportStatus, reportFingerprint, reportHash, reportEventKey, isDuplicateReport, createReportQueue, enqueueReport,
    currentUnanswered, skipVisibleReport, confirmReportAnswer,
    localDayKey, createDailyStats, updateDailyStats, upsertSevenDayHistory,
    classifyOCRConfidence
  };
}
