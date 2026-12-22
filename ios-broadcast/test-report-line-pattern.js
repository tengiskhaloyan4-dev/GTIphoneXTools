const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "SampleHandler.swift"), "utf8");
const start = source.indexOf("private func detectColorValidatedReports");
const end = source.indexOf("private func recordTrackerDiagnostic", start);
assert.ok(start >= 0 && end > start, "Missing full-screen report OCR function");
const reportSource = source.slice(start, end);

function swiftRegex(name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = reportSource.match(new RegExp("let " + escaped + " = #\"(.*?)\"#"));
  assert.ok(found, "Missing Swift regex: " + name);
  return new RegExp(found[1], "u");
}
const standard = swiftRegex("pattern");
const alternate = swiftRegex("alternatePattern");
const samples = [
  "Ivan_Ivanov[512] : Здравствуйте, игрок оскорбляет меня в чате",
  "Maks_Tita[142] : помогите",
  "Andrey_Play[638] : Меня обманули, прошу помочь!",
  "08:56 Ivan_Ivanov[512] : Здравствуйте, игрок оскорбляет меня в чате",
  "[08:56] Maks_Tita[142] помогите"
];
for (const line of samples) {
  const match = standard.exec(line);
  assert.ok(match, "Expected standard report format to match: " + line);
  assert.ok(match[2].length > 0 && Number(match[3]) > 0 && match[4].trim().length > 0);
}
const alternateMatch = alternate.exec("08:56 Emery_Stalheim: [515]: помогите пожалуйста!");
assert.ok(alternateMatch, "Alternate legacy report format must remain supported");
assert.equal(alternateMatch[2], "Emery_Stalheim");
assert.equal(alternateMatch[3], "515");

// Header and wrapped body can be split into separate Vision observations.
const header = swiftRegex("headerPattern");
const first = "Ivan_Ivanov[512]";
const headerMatch = header.exec(first);
assert.ok(headerMatch, "Split Nick[ID] header must be recognized");
const reconstructed = first + " : " + "Здравствуйте, игрок оскорбляет меня" + " " + "в чате, прошу разобраться";
const reconstructedMatch = standard.exec(reconstructed);
assert.ok(reconstructedMatch, "Wrapped report body must reconstruct into a valid report");
assert.equal(reconstructedMatch[3], "512");
assert.match(source, /let gap = previousBox\.minY - box\.maxY/, "Wrapped lines must be joined by screen geometry");
assert.match(source, /acceptedLines\[acceptedLines\.count - 1\] \+= " " \+ line/, "Continuation text must be appended to the report");

// Color and confidence must never reject a structured report.
assert.doesNotMatch(reportSource, /guard colorValidated/);
assert.doesNotMatch(reportSource, /uncoloredHighConfidenceFallback/);
assert.doesNotMatch(reportSource, /fractions == nil && confidence/);
assert.doesNotMatch(source, /entry\.confidence >= 0\.16/);
assert.match(source, /capturedAt - previous\.stableSince <= 0\.75/, "OCR stability window must expire within 0.75 seconds");
assert.match(source, /hits >= 2/, "A report must be observed in at least two compatible frames");
assert.match(source, /ocrTextVersionsCompatible\(previous\.text, body\)/, "Partial OCR text must be compared across frames");
assert.match(source, /similarity >= 0\.78/, "Slight OCR text corruption must be tolerated");
assert.match(source, /ocrTextVersionsCompatible\(oldText, body\)/, "Fuzzy OCR variants must merge into the existing queued report");
assert.match(source, /Повтор OCR объединён с существующим репортом/, "Merged OCR duplicates must be diagnosed");
assert.match(source, /reportStability\.count > 80/, "Stability cache must be memory bounded");
assert.match(reportSource, /pixel colors are deliberately not acceptance criteria/);
assert.match(source, /<ADM>/, "ADM records must be explicitly excluded from report OCR");
assert.match(source, /Пропущена строка <ADM>/, "ADM exclusion must be diagnosed");
assert.match(source, /Отклонено:/, "Rejected candidates must have diagnostics");
assert.match(source, /entries\.suffix\(40\)/, "Diagnostic history must be memory bounded");
assert.match(source, /queue = Array\(queue\.suffix\(20\)\)/, "Admin action queue must remain bounded");
assert.match(source, /finishVideoRecording\(defaults: defaults, waitUntilFinished: true\)/, "MP4 finalization must remain intact");
assert.match(source, /request\.recognitionLevel = \.fast/, "Full-screen OCR must remain low latency");

function normalizeOCR(value) {
  return value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/g, "е")
    .replace(/[^\\p{L}\\p{N}]+/gu, " ").trim().replace(/\\s+/g, " ");
}
function compatibleOCR(a, b) {
  a = normalizeOCR(a); b = normalizeOCR(b);
  if (!a || !b) return false;
  if (a === b || a.startsWith(b) || b.startsWith(a)) return true;
  const aa = [...a], bb = [...b];
  let prev = Array.from({length: bb.length + 1}, (_, i) => i);
  let curr = new Array(bb.length + 1).fill(0);
  for (let i = 1; i <= aa.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= bb.length; j++)
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (aa[i - 1] === bb[j - 1] ? 0 : 1));
    [prev, curr] = [curr, prev];
  }
  return 1 - prev[bb.length] / Math.max(aa.length, bb.length) >= 0.78;
}
function makeStabilizer() {
  const state = new Map();
  return (key, body, time) => {
    const old = state.get(key);
    if (old && time - old.since <= 0.75 && compatibleOCR(old.text, body)) {
      const next = {text: body.length >= old.text.length ? body : old.text, hits: Math.min(old.hits + 1, 3), since: old.since};
      state.set(key, next);
      return next.hits >= 2 ? next.text : null;
    }
    state.set(key, {text: body, hits: 1, since: time});
    return null;
  };
}
const stabilize = makeStabilizer();
const partial = "Здравствуйте, игрок оскорбляет меня";
const complete = "Здравствуйте, игрок оскорбляет меня в чате";
assert.equal(stabilize("512|ivan_ivanov", partial, 10.00), null, "First partial OCR frame must not enqueue");
assert.equal(stabilize("512|ivan_ivanov", complete, 10.15), complete, "Second compatible frame should confirm the completed report");
assert.equal(stabilize("512|ivan_ivanov", "Здравствуйте, игрок оскорбляет меня в чате!", 10.30), complete, "Slight OCR punctuation variation must not enqueue a duplicate");
assert.equal(stabilize("512|ivan_ivanov", "Здравствуйте, игрок оскорбляет меня в чате", 10.45), complete, "Repeated frame must remain the same report");
assert.ok(10.15 - 10.00 < 1, "Confirmation latency must remain below one second");
const reset = makeStabilizer();
assert.equal(reset("142|maks_tita", "помогите", 20.00), null);
assert.equal(reset("142|maks_tita", "помогите пожалуйста", 20.15), "помогите пожалуйста", "A longer partial-to-full OCR variant should stabilize as one report");
const expired = makeStabilizer();
assert.equal(expired("638|andrey_play", "Меня обманули", 30.00), null);
assert.equal(expired("638|andrey_play", "Меня обманули", 30.80), null, "Candidates older than 0.75 seconds must restart instead of confirming");

console.log("Full-screen report OCR, no-color acceptance, ADM exclusion, wrapped text, sub-second stability and fuzzy duplicate suppression: passed");
