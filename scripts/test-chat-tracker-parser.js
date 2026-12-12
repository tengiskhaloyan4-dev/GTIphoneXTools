const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const source = fs.readFileSync("chat-tracker.js", "utf8");
const start = source.indexOf("function classifyReport(");
const end = source.indexOf("function addTrackerReport(", start);
assert.ok(start >= 0 && end > start, "Tracker parser functions must exist");

const mappingFile = JSON.parse(fs.readFileSync("templates/report-answer-mapping.json", "utf8"));
const sandbox = {
  chatTrackerConfig: { patterns: { report: [] } },
  trackerAnswerMappings: mappingFile.report_answer_mappings,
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
  {
    input: "[🟢 вы не ответили на репорт] : [Ivan_Ivanov] [523] : [хелп]",
    id: "523",
    nickname: "Ivan_Ivanov",
    text: "хелп",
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

const answerCases = [
  {
    input: "Пришло новый репорт от игрока (456): Помогите, меня убивают!",
    expected: "Приветствую, помощь уже в пути.",
    category: "Помощь игроку",
  },
  {
    input: "Пришло новый репорт от игрока (457): Достаньте машину из воды",
    expected: "Приветствую, можете помочь себе сами - кнопка эвакуатора на спидометре.",
    category: "Машина: эвакуатор и ремонт",
  },
  {
    input: "Пришло новый репорт от игрока (458): Когда будет собес?",
    expected: "Приветствую, следите за новостями в чате.",
    category: "Новости и расписание мероприятий",
  },
  {
    input: "Пришло новый репорт от игрока (459): Подскажите, где найти секретный остров",
    expected: "Приветствую, уточните ваш вопрос/жалобу.",
    category: "Не определено",
  },
];

for (const test of answerCases) {
  const report = sandbox.parseIncomingReport(test.input, 1700000000000);
  assert.ok(report, "Expected report parser to recognize: " + test.input);
  assert.equal(report.answer, test.expected);
  if (test.category !== "Не определено") assert.equal(report.answerCategory, test.category);
}

console.log("Tracker parser tests passed:", cases.length, "+ answer matching:", answerCases.length);
