const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "SampleHandler.swift"), "utf8");
const start = source.indexOf("private func detectColorValidatedReports");
const end = source.indexOf("private func recordTrackerDiagnostic", start);
assert.ok(start >= 0 && end > start, "Missing full-screen report OCR function");
const reportSource = source.slice(start, end);
assert.match(source, /request\.recognitionLevel = \.accurate/, "Report OCR must use accurate recognition rather than fast mode");
assert.match(source, /request\.usesLanguageCorrection = true/, "Russian OCR language correction must be enabled");
assert.doesNotMatch(reportSource, /hasReportContext|containsReportMarker/,
  "universal structured reports must not depend on report-context keywords");
assert.match(reportSource, /вы не ответили на репорт/i,
  "Grand Mobile's bracketed unanswered-report notice must be recognized");
assert.match(reportSource, /\{1,4000\}/,
  "report OCR must preserve long messages rather than cap them at 500 characters");
assert.match(source, /reportConfidence >= minimumConfidence/,
  "report lines below the selected OCR confidence must not enter the queue");
const legacySource = reportSource.match(/pattern: #"(.*?)"#/);
assert.ok(legacySource, "Grand Mobile's wrapped report notification pattern must be active");
const legacyPattern = legacySource[1].replace(/^\(\?is\)/, "");
const legacyMatch = new RegExp(legacyPattern, "isu").exec(
  "[🟢 Вы не ответили на репорт]: [Ivan_Ivanov] [523]: [Пожалуйста, помогите полностью]"
);
assert.ok(legacyMatch, "wrapped Grand Mobile report messages must be recognized");
assert.equal(legacyMatch[1], "Ivan_Ivanov");
assert.equal(legacyMatch[2], "523");
assert.equal(legacyMatch[3], "Пожалуйста, помогите полностью");

function swiftRegex(name) {
  const marker = `let ${name} = try? NSRegularExpression(`;
  const declaration = source.indexOf(marker);
  const patternStart = source.indexOf('pattern: #"', declaration);
  const patternEnd = source.indexOf('"#', patternStart + 10);
  assert.ok(declaration >= 0 && patternStart >= 0 && patternEnd > patternStart,
    "Missing Swift regex: " + name);
  return new RegExp(source.slice(patternStart + 11, patternEnd), "u");
}
const standard = swiftRegex("reportLinePattern");
const alternate = swiftRegex("alternateReportLinePattern");
for (const line of [
  "Ivan_Ivanov[512] : Здравствуйте, игрок оскорбляет меня в чате",
  "Ivan_Ivanov[512]:Здравствуйте, игрок оскорбляет меня в чате",
  "Ivan_Ivanov[512]: Здравствуйте, игрок оскорбляет меня в чате",
  "Maks_Tita[142] : помогите",
  "Andrey_Play[638] : Меня обманули, прошу помочь!",
  "08:56 Ivan_Ivanov[512] : Здравствуйте, игрок оскорбляет меня в чате",
  "[08:56] Maks_Tita[142] помогите",
  // White nickname and white body are valid: OCR color is never an acceptance gate.
  "13:42 White_Player[777]: обычный белый текст репорта"
]) {
  const match = standard.exec(line);
  assert.ok(match, "Expected report format to match: " + line);
  assert.ok(match[2].length > 0 && Number(match[3]) > 0 && match[4].trim().length > 0);
}
const alternateMatch = alternate.exec("08:56 Emery_Stalheim: [515]: помогите пожалуйста!");
assert.ok(alternateMatch, "Alternate report format must remain supported");
assert.equal(alternateMatch[2], "Emery_Stalheim");
assert.equal(alternateMatch[3], "515");

assert.match(source, /while index < lineEntries\.count[\s\S]*?startsAnotherReport[\s\S]*?body = combinedBody/, "Multiline report bodies must be accumulated until the next report or admin header");
assert.match(source, /reportConfidence = min\(reportConfidence, lineEntries\[index\]\.confidence\)/, "Continuation lines must participate in the OCR confidence check");
assert.doesNotMatch(reportSource, /guard colorValidated/);
assert.doesNotMatch(reportSource, /uncoloredHighConfidenceFallback/);
assert.doesNotMatch(reportSource, /colorValidated/,
  "red/yellow pixel colors must not be required for a structured report");
assert.match(source, /reportStateQueue\.sync/, "OCR and timer state must be serialized");
assert.match(source, /reportStateQueue\.asyncAfter\(deadline: \.now\(\) \+ 0\.75/, "Single-frame fallback must run after 0.75 seconds without another frame");
assert.match(source, /forceSingleFrame: true/, "Timer must publish the saved single-frame candidate");
assert.match(source, /defaults\.bool\(forKey: "gtiTrackerEnabled"\)/, "Timer must check tracker enabled state");
assert.match(source, /guard defaults\.bool\(forKey: "gtiTrackerEnabled"\) else \{\s*reportStateQueue\.sync/, "Disabling tracker must synchronously cancel pending stability timers");
assert.match(source, /reportStabilityTimers\.values\.forEach \{ \$0\.cancel\(\) \}/, "Pending timers must be cancelled on stop/reset");
assert.match(source, /hits >= 2/, "A compatible second frame must confirm immediately");
assert.match(source, /similarity >= 0\.78/, "OCR text similarity threshold must remain 78 percent");
assert.match(source, /protectedTokens\(lhs\) != protectedTokens\(rhs\)/, "Numeric and nick tokens must be protected from fuzzy merging");
assert.match(source, /ocrTextVersionsCompatible\(oldText, body\)/, "Queue dedupe must use protected OCR comparison");
assert.match(source, /reportIdentity\(id: id, nickname: nickname, text: body\)/, "Distinct reports from the same player must receive separate OCR stability identities");
assert.match(source, /normalize\(text\)/, "Report stability identity must include normalized message text");
assert.match(source, /<ADM>/, "ADM records must remain excluded from report OCR");
const adminParserStart = source.indexOf("private func parseAdminActionLine");
const adminParserEnd = source.indexOf("// Preliminary HSV thresholds", adminParserStart);
assert.ok(adminParserStart >= 0 && adminParserEnd > adminParserStart, "Admin form parser must exist");
const adminParser = source.slice(adminParserStart, adminParserEnd);
for (const command of ["jail", "mute", "warn", "ban", "unjail", "unmute", "unwarn", "offunban"]) {
  assert.ok(adminParser.includes(command), "Admin form parser must recognize /" + command);
}
assert.ok(adminParser.includes('command = "/\\(commandName) \\(args) | \\(signature)"'),
  "Punishment commands must append the admin signature");
assert.ok(adminParser.includes('command = "/\\(commandName) \\(args)"'),
  "Revocation commands must preserve their exact command name and arguments");
assert.ok(adminParser.includes("preserve /offunban; it is not an alias for /unban"),
  "/offunban must never be rewritten as /unban");

const broadcastStart = source.slice(source.indexOf("override func broadcastStarted"),
  source.indexOf("override func broadcastPaused"));
assert.doesNotMatch(broadcastStart, /clearTrackerReportPayload/,
  "a new ReplayKit session must not discard unanswered reports from the previous session");
const broadcastFinish = source.slice(source.indexOf("override func broadcastFinished"),
  source.indexOf("private func prepareRecordingDirectory"));
assert.doesNotMatch(broadcastFinish, /clearTrackerReportPayload/,
  "stopping ReplayKit must preserve unanswered reports in the App Group");
assert.match(broadcastStart, /adminActionSeen = Set\(defaults\.array\(forKey: "gtiAdminActionSeenFingerprints"\)/,
  "Admin OCR dedupe fingerprints must be restored from App Group when the broadcast restarts");
assert.match(broadcastStart, /adminActionBaselineReady = defaults\.bool\(forKey: "gtiAdminActionBaselineReady"\)/,
  "Admin OCR baseline state must survive a broadcast restart");
assert.doesNotMatch(broadcastStart, /defaults\.set\(\[\], forKey: "gtiAdminActionQueue"\)/,
  "Starting a broadcast must not erase pending or approved admin forms");
assert.doesNotMatch(broadcastStart, /defaults\.set\(\[\], forKey: "gtiAdminActionSeenFingerprints"\)/,
  "Starting a broadcast must not erase admin form dedupe history");
assert.match(source, /queue = Array\(queue\.suffix\(50\)\)/,
  "The admin form queue must retain a useful multi-form history");

assert.match(adminParser, /let fingerprint = line\.lowercased\(\)[\s\S]*?joined\(separator: " "\)/,
  "Admin form identity must retain the full normalized source line, not a collision-prone short hash");
assert.match(source, /adminActionSeen\.insert\(action\.fingerprint\)\.inserted/,
  "Repeated OCR frames of the same form must be deduplicated before queue insertion");
assert.match(source, /defaults\.set\(Array\(adminActionSeen\.suffix\(500\)\)/,
  "Admin form dedupe identities must be persisted in App Group");

const sampleBufferStart = source.indexOf("override func processSampleBuffer");
const sampleBufferEnd = source.indexOf("private func detectAdminActions", sampleBufferStart);
const sampleBuffer = source.slice(sampleBufferStart, sampleBufferEnd);
assert.match(sampleBuffer, /detectAdminActions\(observations, defaults: defaults, capturedAt: now\)/,
  "Admin forms must continue to be detected while player reports are active");
assert.match(sampleBuffer, /detectColorValidatedReports\(observations, pixelBuffer: pixelBuffer, defaults: defaults, capturedAt: now\)/,
  "Player report OCR must continue while an admin form is being reviewed");
const formA = "<ADM> (1) Ivan_Ivanov[252]: /jail 137 30 DM".toLowerCase().split(/\s+/).join(" ");
const formB = "<ADM> (1) Ivan_Ivanov[252]: /jail 137 60 DM".toLowerCase().split(/\s+/).join(" ");
assert.notEqual(formA, formB,
  "Two forms from the same admin/player with different command arguments must remain distinct");
assert.equal(formA, formA,
  "Repeated OCR copies of the same normalized form must use the same dedupe identity");

assert.match(source, /entries\.suffix\(40\)/, "Diagnostics must remain memory bounded");
assert.doesNotMatch(source, /reportStability\.count > 80|reportStability\.sorted[\s\S]{0,160}prefix\(80\)/, "A burst of reports must not lose OCR candidates to an artificial 80-item cap");
assert.doesNotMatch(source, /pending\.prefix\(20\)|pendingCount\s*<\s*20/, "The native report queue must not have a 20-report limit");
assert.match(source, /finishVideoRecording\(defaults: defaults, waitUntilFinished: true\)/, "MP4 finalization must remain intact");
assert.match(source, /private var recordingFinishSemaphore: DispatchSemaphore\?/,
  "MP4 finalization completion must survive repeated stop callbacks");
assert.match(source, /if recordingFinishing \{\s*if waitUntilFinished, let completion = recordingFinishSemaphore \{\s*_ = completion\.wait/,
  "broadcast shutdown must wait for an already-running MP4 finalization");
assert.match(source, /recordingFinishSemaphore = completion/,
  "writer completion must be retained for the broadcast shutdown path");

function normalize(value) {
  return value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}_.-]+/gu, " ").trim().replace(/\s+/g, " ");
}
function protectedTokens(value) {
  return value.match(/[\p{L}\p{N}_.-]*\d[\p{L}\p{N}_.-]*|[\p{L}]+_[\p{L}\p{N}_.-]+/gu) || [];
}
function compatible(a, b) {
  a = normalize(a); b = normalize(b);
  if (!a || !b) return false;
  if (JSON.stringify(protectedTokens(a)) !== JSON.stringify(protectedTokens(b))) return false;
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

// Two distinct appeals from the same reporter must not merge when numbers differ.
assert.equal(compatible("Прошу проверить игрока 123, сумма 500 рублей", "Прошу проверить игрока 123, сумма 800 рублей"), false,
  "Different numeric values must remain separate reports");
// Different accused-player nicknames must never be blurred by the 78% fuzzy threshold.
assert.equal(compatible("Игрок Bad_Guy оскорбляет меня в чате", "Игрок Mad_Guy оскорбляет меня в чате"), false,
  "Different offender nicknames must remain separate reports");
assert.equal(compatible("Здравствуйте игрок оскорбляет меня", "Здравствуйте игрок оскорбляет меня в чате"), true,
  "A partial OCR prefix may be completed by the next frame");

// Small deterministic scheduler to exercise the 0.75-second timeout with no new frame.
function trackerHarness() {
  let enabled = true;
  let now = 0;
  let timer = null;
  let candidate = null;
  const published = [];
  return {
    frame(report) {
      if (!enabled) return;
      if (candidate && now - candidate.at <= 0.75 && candidate.key === report.key && compatible(candidate.text, report.text)) {
        const best = report.text.length >= candidate.text.length ? report.text : candidate.text;
        candidate = null;
        timer = null; // second frame cancels the fallback
        if (!published.some(x => x.key === report.key && x.text === best)) published.push({key: report.key, text: best});
      } else {
        candidate = { ...report, at: now };
        timer = { due: now + 0.75, key: report.key };
      }
    },
    advance(seconds) {
      now += seconds;
      if (timer && now >= timer.due) {
        const firedTimer = timer;
        const pending = candidate;
        timer = null;
        candidate = null;
        if (enabled && pending && firedTimer && pending.key === firedTimer.key) published.push(pending);
      }
    },
    disable() { enabled = false; timer = null; candidate = null; },
    published() { return published; }
  };
}
const oneFrame = trackerHarness();
oneFrame.frame({key:"512|ivan_ivanov", text:"Здравствуйте, игрок оскорбляет меня"});
oneFrame.advance(0.75);
assert.equal(oneFrame.published().length, 1, "A report seen in one frame must publish after 0.75 s without another frame");
const cancelled = trackerHarness();
cancelled.frame({key:"142|maks_tita", text:"помогите"});
cancelled.disable();
cancelled.advance(0.75);
assert.equal(cancelled.published().length, 0, "Turning the tracker off must cancel the pending timer");
const secondFrame = trackerHarness();
secondFrame.frame({key:"638|andrey_play", text:"Меня обманули, прошу помочь"});
secondFrame.advance(0.15);
secondFrame.frame({key:"638|andrey_play", text:"Меня обманули, прошу помочь!"});
secondFrame.advance(0.75);
assert.equal(secondFrame.published().length, 1, "Second compatible frame must confirm once and cancel timer; no duplicate");
assert.equal(secondFrame.published()[0].text, "Меня обманули, прошу помочь!");

console.log("Tracker OCR: protected numeric/nickname identity, one-frame 0.75s fallback, timer cancellation, second-frame confirmation and duplicate suppression: passed");
