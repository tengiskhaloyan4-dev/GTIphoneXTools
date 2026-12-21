const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync(require("node:path").join(__dirname, "SampleHandler.swift"), "utf8");

const reportSource = source.slice(source.indexOf("private func detectColorValidatedReports"));
assert.ok(reportSource.length > 0, "Missing report OCR function");

function swiftRegex(name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = reportSource.match(new RegExp('let ' + escaped + ' = #"(.*?)"#'));
  assert.ok(match, "Missing Swift regex: " + name);
  return new RegExp(match[1], "u");
}

const standard = swiftRegex("pattern");
const alternate = swiftRegex("alternatePattern");
const samples = [
  { line: "08:56 Emery_Stalheim[515] помогите пожалуйста!", regex: standard },
  { line: "08:56 Emery_Stalheim: [515]: помогите пожалуйста!", regex: alternate }
];
for (const sample of samples) {
  const match = sample.regex.exec(sample.line);
  assert.ok(match, "Expected report line to match: " + sample.line);
  assert.equal(match[2], "Emery_Stalheim");
  assert.equal(match[3], "515");
  assert.equal(match[4], "помогите пожалуйста!");
}
assert.equal(alternate.test("08:56 Emery_Stalheim: просто привет"), false);
assert.equal(alternate.test("08:56 обычное сообщение без ID"), false);
assert.match(reportSource, /fractions == nil && confidence >= 0\.72/, "A high-confidence full-screen OCR fallback should accept explicit report lines when color sampling is unavailable");
assert.match(source, /request\.recognitionLevel = \.fast/, "Tracker OCR should use the low-latency Vision mode");
assert.match(source, /capturedAt - previous\.stableSince >= 0\.15/, "Report stability window should stay below 0.2 seconds");
assert.match(source, /finishVideoRecording\(defaults: defaults, waitUntilFinished: true\)/, "Broadcast shutdown must wait for MP4 finalization");
console.log("Grand Mobile report formats, low-latency OCR and MP4 finalization: passed");
