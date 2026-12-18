"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const u = require("./updates");

const rel = (id, tag, over = {}) => ({
  id, tag_name: tag, name: `Build ${tag}`, body: "• fix", draft: false, prerelease: false,
  published_at: new Date(1700000000000 + id * 1000).toISOString(), html_url: "https://github.com/x/y/releases/" + tag,
  assets: [{ name: "GTIphoneXTools.ipa", state: "uploaded", browser_download_url: `https://github.com/x/y/releases/download/${tag}/GTIphoneXTools.ipa` }], ...over
});

// repo resolution: legacy / garbage → target
assert.equal(u.resolveRepo("bkiki7784-ux/Tools"), u.TARGET_REPO);
assert.equal(u.resolveRepo(""), u.TARGET_REPO);
assert.equal(u.resolveRepo("not a repo"), u.TARGET_REPO);
assert.equal(u.resolveRepo("tengiskhaloyan4-dev/GTIphoneXTools"), u.TARGET_REPO);

// publishable
assert.ok(u.isReleasePublishable(rel(1, "build-1")));
assert.ok(!u.isReleasePublishable(rel(1, "build-1", { assets: [] })));
assert.ok(!u.isReleasePublishable(rel(1, "build-1", { draft: true })));
assert.ok(!u.isReleasePublishable(rel(1, "build-1", { prerelease: true })));
assert.ok(!u.isReleasePublishable(rel(1, "build-1", { assets: [{ name: "a.ipa", state: "starter" }] })));
assert.equal(u.buildNumberFromTag("build-42"), 42);
assert.equal(u.buildNumberFromTag("v1.0.7"), 7);
assert.equal(u.buildNumberFromTag("zzz"), null);

// request creation
const req = u.releaseToRequest(rel(5, "build-5"), "abc");
assert.equal(req.version, "build-5"); assert.equal(req.buildNumber, 5);
assert.equal(req.status, "pending"); assert.equal(req.releaseId, 5);
assert.match(req.downloadUrl, /GTIphoneXTools\.ipa$/);

// intake: first run queues only the newest, marks older seen
let plan = u.planReleaseIntake([rel(1, "build-1"), rel(2, "build-2"), rel(3, "build-3")], { seen: [], initialised: false }, []);
assert.deepEqual(plan.toQueue.map(r => r.id), [3]); assert.deepEqual(plan.markSeen, [1, 2]);
// later run: everything new is queued, oldest first
plan = u.planReleaseIntake([rel(4, "build-4"), rel(3, "build-3"), rel(5, "build-5")], { seen: [1, 2, 3], initialised: true }, []);
assert.deepEqual(plan.toQueue.map(r => r.id), [4, 5]);
// repeat run (already pending/approved/rejected requests) → nothing, no duplicates
plan = u.planReleaseIntake([rel(4, "build-4")], { seen: [], initialised: true }, [{ releaseId: 4, status: "rejected" }]);
assert.equal(plan.toQueue.length, 0);
// release without IPA yet is picked up later once the asset appears
plan = u.planReleaseIntake([rel(6, "build-6", { assets: [] })], { seen: [], initialised: true }, []);
assert.equal(plan.toQueue.length, 0);
plan = u.planReleaseIntake([rel(6, "build-6")], { seen: [], initialised: true }, []);
assert.equal(plan.toQueue.length, 1);

// compare / change detection
const cmp = (files, msgs = ["a"]) => ({ files: files.map(f => ({ filename: f })), commits: msgs.map((m, i) => ({ sha: "abcdef" + i + "0", commit: { message: m } })) });
assert.ok(u.touchesApp(cmp(["index.html"])));
assert.ok(u.touchesApp(cmp(["ios-native/X.swift"])));
assert.ok(!u.touchesApp(cmp(["bot/index.js", "README.md"])));
assert.ok(!u.touchesApp(cmp(["update-manifest.json"])));
const sum = u.summariseCompare(cmp(["index.html"], ["feat: one", "Merge branch x", "fix: two"]));
assert.equal(sum.count, 2); assert.match(sum.text, /fix: two/);

// run status
assert.match(u.describeRun(null), /Ожидание/);
assert.match(u.describeRun({ status: "in_progress" }), /Идёт/);
assert.match(u.describeRun({ status: "completed", conclusion: "success" }), /успешно/);
assert.match(u.describeRun({ status: "completed", conclusion: "failure" }), /failure/);

(async () => {
  // sha256 streaming
  const data = Buffer.from("fake ipa bytes".repeat(1000));
  const fakeFetch = async () => ({ ok: true, body: Readable.from([data.subarray(0, 100), data.subarray(100)]) });
  const r = await u.sha256OfUrl("https://x", fakeFetch);
  assert.equal(r.sha256, crypto.createHash("sha256").update(data).digest("hex")); assert.equal(r.size, data.length);
  await assert.rejects(u.sha256OfUrl("https://x", async () => ({ ok: false, status: 404 })), /404/);

  // GitHub client: auth header, dispatch endpoint, error propagation
  const calls = [];
  const gh = u.makeGitHub({ repo: u.TARGET_REPO, token: "tok", fetchImpl: async (url, o) => {
    calls.push({ url, o });
    if (url.includes("/dispatches")) return { ok: true, status: 204, text: async () => "" };
    if (url.includes("/compare/")) return { ok: false, status: 404, text: async () => '{"message":"Not Found"}' };
    return { ok: true, status: 200, text: async () => '{"workflow_runs":[]}' };
  } });
  await gh.dispatchBuild();
  assert.equal(calls[0].o.method, "POST");
  assert.ok(calls[0].url.includes("/repos/tengiskhaloyan4-dev/GTIphoneXTools/actions/workflows/build-ipa.yml/dispatches"));
  assert.equal(calls[0].o.headers.Authorization, "Bearer tok");
  assert.deepEqual(JSON.parse(calls[0].o.body), { ref: "main" });
  await assert.rejects(gh.compare("a", "main"), /404: Not Found/);
  assert.ok(!JSON.stringify(calls).includes("bkiki7784"));
  console.log("bot updates tests passed");
})().catch(e => { console.error(e); process.exit(1); });
