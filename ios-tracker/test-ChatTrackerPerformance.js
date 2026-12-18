"use strict";
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const Core = require("./ChatTrackerCore");

function measure(name, text, expectedReports, rounds = 100) {
  let parseMs = 0;
  let queueMs = 0;
  for (let round = 0; round < rounds; round += 1) {
    const parseStarted = performance.now();
    const reports = Core.parseReportTexts(text);
    parseMs += performance.now() - parseStarted;
    assert.equal(reports.length, expectedReports, `${name}: parsed report count`);

    const queueStarted = performance.now();
    let queue = [];
    for (const report of reports) queue = Core.enqueueReport(queue, report).queue;
    queueMs += performance.now() - queueStarted;
    assert.equal(queue.length, expectedReports, `${name}: queue report count`);
  }
  console.log(
    `${name}: parser ${(parseMs / rounds).toFixed(3)} ms/op; queue ${(queueMs / rounds).toFixed(3)} ms/op (${rounds} host runs)`
  );
}

const short = "Максим_Test-123[512]: Меня убили, помогите!";
const longBody = "Длинное обращение с подробностями. ".repeat(80);
const five = Array.from({ length: 5 }, (_, index) =>
  `Player_${index + 1}[${601 + index}]: Сообщение номер ${index + 1}`
).join("\n");

measure("short report", short, 1);
measure("long report (>1000 chars)", `Long.Player-9[777]: ${longBody}`, 1);
measure("five reports", five, 5);

let duplicateParseMs = 0;
for (let round = 0; round < 100; round += 1) {
  let queue = [];
  const started = performance.now();
  for (let frame = 0; frame < 20; frame += 1) {
    const parsed = Core.parseReportTexts(short);
    for (const report of parsed) queue = Core.enqueueReport(queue, report).queue;
  }
  duplicateParseMs += performance.now() - started;
  assert.equal(queue.length, 1, "repeated OCR frames must not duplicate a report");
}
console.log(`repeated OCR (20 frames): ${(duplicateParseMs / 100).toFixed(3)} ms/sequence; no duplicates`);

let refinementMs = 0;
for (let round = 0; round < 100; round += 1) {
  let queue = [];
  const started = performance.now();
  queue = Core.enqueueReport(queue, {
    id: "888", nickname: "Refine.Player", text: "Меня убили", createdAt: 1000
  }).queue;
  const result = Core.enqueueReport(queue, {
    id: "888", nickname: "Refine.Player",
    text: "Меня убили без причины, прошу разобраться!", createdAt: 1001
  });
  refinementMs += performance.now() - started;
  assert.equal(result.queue.length, 1, "OCR refinement must update, not duplicate");
  assert.equal(result.queue[0].text, "Меня убили без причины, прошу разобраться!");
}
console.log(`partial-text refinement: ${(refinementMs / 100).toFixed(3)} ms/op; one queue item`);
console.log("Synthetic host benchmarks only; these do not measure ReplayKit, iOS OCR, or keyboard latency.");
