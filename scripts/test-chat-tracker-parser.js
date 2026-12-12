const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const source = fs.readFileSync("chat-tracker.js", "utf8");
const start = source.indexOf("function classifyReport(");
const end = source.indexOf("function addTrackerReport(", start);
assert.ok(start >= 0 && end > start, "Tracker parser functions must exist");

const sandbox = {
  chatTrackerConfig: { patterns: { report: [] } },
};
vm.runInNewContext(source.slice(start, end), sandbox);

const cases = [
  {
    input: "Пришло новый репорт от игрока (456): помогите я застряла!",
    id: "456",
    text: "помогите я застряла!",
  },
  {
    input: "Пришёл новый репорт от игрока Player_One (789): подозрение на читы",
    id: "789",
    nickname: "Player_One",
    text: "подозрение на читы",
  },
  {
    input: "Новый репорт от PlayerTwo [1234]: оскорбляет игроков",
    id: "1234",
    nickname: "PlayerTwo",
    text: "оскорбляет игроков",
  },
  {
    input: "Репорт (999): застрял в текстурах",
    id: "999",
    text: "застрял в текстурах",
  },
];

for (const test of cases) {
  const report = sandbox.parseIncomingReport(test.input, 1700000000000);
  assert.ok(report, "Expected parser to recognize: " + test.input);
  assert.equal(report.id, test.id);
  assert.equal(report.text, test.text);
  if (test.nickname) assert.equal(report.nickname, test.nickname);
  assert.equal(report.createdAt, 1700000000000);
}

console.log("Tracker parser tests passed:", cases.length);
