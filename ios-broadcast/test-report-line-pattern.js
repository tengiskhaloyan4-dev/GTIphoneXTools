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
assert.match(source, /isAdjacent\(_ previous: CGRect, _ next: CGRect\)/, "Wrapped lines must be joined by screen geometry");
assert.match(source, /acceptedLines\[acceptedLines\.count - 1\] \+= " " \+ line/, "Continuation text must be appended to the report");

// Color and confidence must never reject a structured report.
assert.doesNotMatch(reportSource, /guard colorValidated/);
assert.doesNotMatch(reportSource, /uncoloredHighConfidenceFallback/);
assert.doesNotMatch(reportSource, /fractions == nil && confidence/);
assert.doesNotMatch(source, /entry\.confidence >= 0\.16/);
assert.doesNotMatch(source, /capturedAt - previous\.stableSince/);
assert.match(reportSource, /pixel colors are deliberately not acceptance criteria/);
assert.match(source, /<ADM>/, "ADM records must be explicitly excluded from report OCR");
assert.match(source, /Пропущена строка <ADM>/, "ADM exclusion must be diagnosed");
assert.match(source, /Отклонено:/, "Rejected candidates must have diagnostics");
assert.match(source, /entries\.suffix\(40\)/, "Diagnostic history must be memory bounded");
assert.match(source, /queue = Array\(queue\.suffix\(20\)\)/, "Admin action queue must remain bounded");
assert.match(source, /finishVideoRecording\(defaults: defaults, waitUntilFinished: true\)/, "MP4 finalization must remain intact");
assert.match(source, /request\.recognitionLevel = \.fast/, "Full-screen OCR must remain low latency");
console.log("Full-screen report format, multiline reconstruction, no-color acceptance, ADM exclusion and bounded diagnostics: passed");
