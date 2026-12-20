/* Extensible OCR parser for the /getinfo player-information block.
 * Add real-world patterns to INFO_PATTERNS after a verified screenshot is supplied.
 * Never accept a result unless the target player's ID is present in the same OCR block.
 */
"use strict";

const INFO_PATTERNS = Object.freeze({
  playerId: [
    (id) => new RegExp("(?:player\\s*id|игрок\\s*id|id\\s*игрока|id)\\s*[:#=]?\\s*" + id + "\\b", "i"),
    (id) => new RegExp("(?:игрок|player)[^\\n]{0,80}\\[" + id + "\\]", "i")
  ],
  noPunishment: /(?:наказаний\s+нет|нет\s+наказани[йя]|no\s+punishments|punishment\s*:\s*none)/i,
  punishment: /(?:наказание|punishment|тип наказания|тип)\s*[:：]\s*(jail|mute|ban|джайл|мут|бан|[a-zа-я_-]+)/i,
  duration: /(?:срок|время|duration|time left|осталось)\s*[:：]\s*([^\r\n,;]+)/i
});

function parsePunishmentInfo(input, expectedId) {
  const text = String(input || "");
  const id = String(expectedId || "");
  if (!/^\d{1,12}$/.test(id) || Number(id) <= 0) return null;
  if (!INFO_PATTERNS.playerId.some(makePattern => makePattern(id).test(text))) return null;
  if (INFO_PATTERNS.noPunishment.test(text)) {
    return { playerId: id, hasPunishment: false, punishment: "", duration: "" };
  }
  const punishment = text.match(INFO_PATTERNS.punishment);
  const duration = text.match(INFO_PATTERNS.duration);
  if (!punishment || !duration || !punishment[1].trim() || !duration[1].trim()) return null;
  return {
    playerId: id,
    hasPunishment: true,
    punishment: punishment[1].trim().toLowerCase(),
    duration: duration[1].trim()
  };
}

const api = { INFO_PATTERNS, parsePunishmentInfo };
if (typeof window !== "undefined") window.GTIPunishmentInfoParser = api;
if (typeof module !== "undefined" && module.exports) module.exports = api;
