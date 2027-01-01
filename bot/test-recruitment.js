"use strict";
const assert=require("node:assert/strict");
const r=require("./recruitment");
const assistant=`1. Дата: 31.12.2026
2. Ваш тег: Test_User
3. Ваш возраст: 18
4. Почему мы должны взять именно вас? Я уже помогал участникам разбираться с настройками и могу привести примеры решений. Я умею спокойно объяснять сложные действия и доводить обращения до результата.
5. Готовы ли вы отвечать на тикеты? Да, готов отвечать ежедневно и передавать сложные вопросы руководителю.
6. Насколько хорошо вы знаете систему GTIphoneXTools? Хорошо знаю основные разделы, настройки и порядок обработки обращений. Если встречу незнакомую функцию, сначала изучу инструкцию и проверю её.
7. Готовы ли вы получить ЧСАдминистрации если не отстоите испытательный срок? Да, понимаю условия испытательного срока и согласен с ответственностью.
8. Готовы ли вы пройти обзвон? Да, готов пройти обзвон в согласованное время.`;
const media=`1. Дата: 31.12.2026
2. Ваш тег: Media_User
3. Ваш возраст: 19
4. Почему мы должны взять именно вас? Я умею планировать публикации и выполнять задачи в срок. Могу показать примеры своих работ и спокойно принимать правки.
5. Выберете одну из сфер вашей деятельности: Монтаж
6. Почему вы хотите именно в данную сферу? Хочу заниматься монтажом, потому что умею собирать короткие ролики, подбирать темп и делать понятные переходы.
7. Ваши главные качества: Внимательность, дисциплина, умение работать с обратной связью и соблюдать сроки.
8. Готовы ли вы пройти собеседование? Да, готов пройти собеседование.`;
const a=r.evaluateApplication(assistant,"assistant"),m=r.evaluateApplication(media,"media");
assert.equal(a.complete,true);assert.equal(m.complete,true);
assert.equal(r.evaluateApplication(assistant.replace(/8\. Готовы[^\n]*/,""),"assistant").complete,false);
assert.equal(r.evaluateApplication(assistant.replace("18","13"),"assistant").complete,false);
assert.equal(r.evaluateApplication(media.replace("Монтаж","Игры"),"media").complete,false);
assert.notEqual(a.score,m.score);

const copied="Я помогал участникам разбираться с настройками системы и могу привести конкретные примеры решений. Я умею спокойно объяснять сложные действия и доводить обращения до результата.";
const nearCopy="Я помогал участникам разбираться с настройками системы и могу привести конкретные примеры решений. Я умею спокойно объяснять сложные действия и доводить обращения до результата.";
assert.equal(r.substantiveSimilarity(copied,nearCopy),1,"A full substantive answer copy should be detected.");
assert.ok(r.substantiveSimilarity(copied,"Я люблю работать в команде, изучать новые инструменты и помогать людям решать разные вопросы.")<0.88,"Generic shared words must not count as a copied answer.");
assert.equal(r.REFUSAL_REASONS.length,21,"All refusal reasons should be available to reviewers.");
assert.ok(r.refusalReason("copy").includes("подтверждено"),"Copy refusal must require confirmed evidence.");
assert.equal(r.refusalReason("other"),null,"Custom reason must require reviewer text.");
assert.equal(r.refusalReason("unknown"),null,"Unknown reason IDs must not be accepted.");
console.log("Recruitment validation tests passed:",{assistant:a.score,media:m.score,refusalReasons:r.REFUSAL_REASONS.length});
