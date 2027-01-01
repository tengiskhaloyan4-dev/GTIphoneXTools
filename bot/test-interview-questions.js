"use strict";
const assert = require("node:assert/strict");
const { INTERVIEW_TRACKS, getTrack, evaluateInterview } = require("./interview-questions");

assert.deepEqual(Object.keys(INTERVIEW_TRACKS).sort(), ["assistant", "media"]);
assert.equal(getTrack("assistant").questions.length, 15);
assert.equal(getTrack("media").questions.length, 15);
assert.equal(getTrack("unknown"), null);
assert.equal(new Set(getTrack("assistant").questions.map(q => q.id)).size, 15);
assert.equal(new Set(getTrack("media").questions.map(q => q.id)).size, 15);
assert.ok(getTrack("assistant").questions.every(q => q.id.startsWith("assistant-")));
assert.ok(getTrack("media").questions.every(q => q.id.startsWith("media-")));
assert.notEqual(getTrack("assistant").questions[0].question, getTrack("media").questions[0].question);

const emptyAssistant = evaluateInterview("assistant", {});
const emptyMedia = evaluateInterview("media", {});
assert.equal(emptyAssistant.details.length, 15);
assert.equal(emptyMedia.details.length, 15);
assert.equal(emptyAssistant.maxPoints, 15);
assert.equal(emptyMedia.maxPoints, 15);
assert.equal(emptyAssistant.passThreshold, 8.5);
assert.equal(emptyMedia.passThreshold, 8.5);
assert.equal(emptyAssistant.total, 0);
assert.equal(emptyMedia.total, 0);
assert.equal(emptyAssistant.passedThreshold, false);
assert.equal(emptyMedia.passedThreshold, false);
assert.throws(() => evaluateInterview("player", {}), /Unknown interview track/);
console.log("Auto Interview question-bank tests passed.");
