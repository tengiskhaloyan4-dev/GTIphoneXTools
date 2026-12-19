const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const ffmpeg = require("ffmpeg-static");

const root = path.resolve(__dirname, "..");
const source = path.join(root, "Resources", "Voice", "audio_compressed.mp3");
const csvPath = path.join(root, "Resources", "Voice", "cut_report.csv");
const outputDir = path.join(root, "Resources", "Voice", "Lines");
const manifestPath = path.join(root, "voice-lines.js");

function parseCsv(input) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (ch !== "\r") field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

if (!ffmpeg || !fs.existsSync(ffmpeg)) throw new Error("Bundled ffmpeg-static binary is unavailable for this runner");
if (!fs.existsSync(source) || !fs.statSync(source).size) throw new Error("Missing source recording: " + source);
if (!fs.existsSync(csvPath)) throw new Error("Missing voice timing CSV: " + csvPath);
const rows = parseCsv(fs.readFileSync(csvPath, "utf8").replace(/^\uFEFF/, ""));
const header = rows.shift();
const col = Object.fromEntries(header.map((name, index) => [name, index]));
const entries = rows.filter(row => row[col.filename]).map(row => ({
  id: Number(row[col.index]) + 1,
  filename: row[col.filename],
  start_s: Number(row[col.start_s]),
  end_s: Number(row[col.end_s]),
  duration_s: Number(row[col.dur_s]),
  text: row[col.text],
  check: row[col.check] || ""
}));
if (entries.length !== 90) throw new Error("Expected exactly 90 voice rows, found " + entries.length);
for (let i = 0; i < entries.length; i++) {
  if (entries[i].id !== i + 1 || entries[i].filename !== String(i + 1).padStart(3, "0") + ".mp3") {
    throw new Error("Unexpected voice line order at row " + (i + 1));
  }
  if (!Number.isFinite(entries[i].start_s) || !Number.isFinite(entries[i].end_s) || entries[i].end_s <= entries[i].start_s || !entries[i].text) {
    throw new Error("Invalid timing or text for " + entries[i].filename);
  }
}
fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });
for (const entry of entries) {
  const output = path.join(outputDir, entry.filename);
  const duration = (entry.end_s - entry.start_s).toFixed(3);
  const result = spawnSync(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-ss", entry.start_s.toFixed(3), "-i", source,
    "-t", duration, "-map", "0:a:0", "-vn",
    "-ac", "1", "-ar", "24000", "-c:a", "libmp3lame", "-b:a", "64k",
    output
  ], { encoding: "utf8" });
  if (result.error || result.status !== 0 || !fs.existsSync(output) || fs.statSync(output).size < 1000) {
    throw new Error("Failed to create " + entry.filename + ": " + (result.stderr || result.error?.message || result.status));
  }
}
const files = fs.readdirSync(outputDir).filter(name => /^\d{3}\.mp3$/.test(name));
if (files.length !== 90) throw new Error("Expected 90 generated MP3 files, found " + files.length);
fs.writeFileSync(manifestPath, "/* Generated from Resources/Voice/cut_report.csv. */\nwindow.GTI_VOICE_LINES = " + JSON.stringify(entries) + ";\n");
console.log("Generated and verified 90 recorded voice clips in " + outputDir);
