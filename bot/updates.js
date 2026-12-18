"use strict";

// Pure helpers + GitHub client for the update pipeline (no Discord dependency,
// so everything here is unit-tested in bot/test-updates.js).

const crypto = require("node:crypto");

const TARGET_REPO = "tengiskhaloyan4-dev/GTIphoneXTools";
const LEGACY_REPOS = ["bkiki7784-ux/Tools"];
const WORKFLOW_FILE = "build-ipa.yml";
const DEFAULT_BRANCH = "main";

function resolveRepo(envValue) {
  const value = String(envValue || "").trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(value)) return TARGET_REPO;
  if (LEGACY_REPOS.some(r => r.toLowerCase() === value.toLowerCase())) return TARGET_REPO;
  return value;
}

// HTTP header values must be Latin-1 (ByteString). A token pasted with quotes, a
// "Bearer " prefix, stray whitespace or Cyrillic text breaks fetch() with
// "Cannot convert argument to a ByteString". Normalise, and report invalid values.
function normalizeToken(raw) {
  let t = String(raw || "").trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  t = t.replace(/^(bearer|token)\s+/i, "");
  return t;
}
function isValidToken(t) {
  return /^[\x21-\x7e]+$/.test(t); // printable ASCII, no spaces
}

function makeGitHub({ repo, token: rawToken, fetchImpl = fetch }) {
  const token = normalizeToken(rawToken);
  let token_error = null;
  if (token && !isValidToken(token)) {
    const bad = [...token].findIndex(c => !/[\x21-\x7e]/.test(c));
    const err = new Error(`GITHUB_TOKEN содержит недопустимый символ (позиция ${bad + 1}) — вероятно, в переменную вставлен русский текст вместо токена. Вставьте токен вида ghp_… или github_pat_…`);
    err.code = "INVALID_TOKEN";
    token_error = err;
  }
  async function api(path, { method = "GET", body } = {}) {
    if (token_error) throw token_error;
    const headers = {
      Accept: "application/vnd.github+json",
      "User-Agent": "GTIphoneXTools-Discord-Bot",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers["Content-Type"] = "application/json";
    const res = await fetchImpl(`https://api.github.com${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 204) return null;
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
    if (!res.ok) {
      const err = new Error(`GitHub ${method} ${path} → ${res.status}${json?.message ? `: ${json.message}` : ""}`);
      err.status = res.status;
      throw err;
    }
    return json;
  }
  return {
    repo,
    hasToken: Boolean(token) && !token_error,
    api,
    listReleases: () => api(`/repos/${repo}/releases?per_page=10`),
    getRelease: tag => api(`/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`),
    compare: (base, head) => api(`/repos/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`),
    getBranch: branch => api(`/repos/${repo}/branches/${encodeURIComponent(branch)}`),
    dispatchBuild: (ref = DEFAULT_BRANCH) =>
      api(`/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`, { method: "POST", body: { ref } }),
    listRuns: (extra = "") =>
      api(`/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?branch=${DEFAULT_BRANCH}&per_page=10${extra}`),
    getRun: id => api(`/repos/${repo}/actions/runs/${id}`),
    // Permission audit: Actions + Releases need a token with write access.
    async audit() {
      const out = { repo, tokenPresent: Boolean(token), canReadRepo: false, canPush: null, workflowFound: false, errors: [] };
      try {
        const info = await api(`/repos/${repo}`);
        out.canReadRepo = true;
        out.canPush = info.permissions ? Boolean(info.permissions.push) : null;
      } catch (e) { out.errors.push(e.message); }
      try {
        await api(`/repos/${repo}/actions/workflows/${WORKFLOW_FILE}`);
        out.workflowFound = true;
      } catch (e) { out.errors.push(e.message); }
      return out;
    }
  };
}

function isReleasePublishable(release) {
  return Boolean(release) && !release.draft && !release.prerelease && findIpa(release) !== null;
}

function findIpa(release) {
  const ipa = (release?.assets || []).find(a => /\.ipa$/i.test(a.name) && (!a.state || a.state === "uploaded"));
  return ipa || null;
}

function findManifestAsset(release) {
  return (release?.assets || []).find(a => a.name === "update-manifest.json") || null;
}

// "build-42" → 42; "v1.0.42" → 42; anything else → null.
function buildNumberFromTag(tag) {
  const m = /^(?:build-|v?\d+\.\d+\.)(\d+)$/.exec(String(tag || ""));
  return m ? Number(m[1]) : null;
}

function releaseToRequest(release, id = crypto.randomUUID().slice(0, 8)) {
  const ipa = findIpa(release);
  if (!ipa) throw new Error(`Release ${release?.tag_name} has no IPA asset`);
  const notes = String(release.body || "").trim();
  return {
    id,
    title: release.name || `GTIphoneXTools — ${release.tag_name}`,
    body: notes,
    changelog: notes,
    version: release.tag_name,
    buildNumber: buildNumberFromTag(release.tag_name),
    downloadUrl: ipa.browser_download_url,
    assetName: ipa.name,
    runUrl: release.html_url,
    releaseId: release.id,
    source: "github-actions",
    notifyEveryone: true,
    createdAt: release.published_at || release.created_at || new Date().toISOString(),
    messageId: null,
    status: "pending"
  };
}

// Decide what to do with the list of releases the poller sees.
// `state` = { seen: [releaseId...], initialised: bool }.
// First ever run: only the newest publishable release is queued, older ones are
// marked seen (otherwise an old backlog floods /menu).
function planReleaseIntake(releases, state, existingRequests) {
  const known = new Set((state.seen || []).map(String));
  for (const r of existingRequests) if (r.releaseId !== undefined) known.add(String(r.releaseId));
  const publishable = (releases || []).filter(isReleasePublishable)
    .sort((a, b) => new Date(a.published_at || a.created_at) - new Date(b.published_at || b.created_at));
  let toQueue = publishable.filter(r => !known.has(String(r.id)));
  const markSeen = [];
  if (!state.initialised && toQueue.length > 1) {
    markSeen.push(...toQueue.slice(0, -1).map(r => r.id));
    toQueue = toQueue.slice(-1);
  }
  return { toQueue, markSeen };
}

function summariseCompare(cmp, limit = 12) {
  const commits = (cmp?.commits || []).filter(c => !/^Merge /.test(c.commit?.message || ""));
  const lines = commits.slice(-limit).reverse().map(c => `• ${String(c.commit.message).split("\n")[0].slice(0, 120)} (\`${c.sha.slice(0, 7)}\`)`);
  const extra = commits.length > limit ? `\n…и ещё ${commits.length - limit}` : "";
  return { count: commits.length, text: lines.join("\n") + extra, files: (cmp?.files || []).length };
}

// Only changes to files that go into the IPA justify a new build.
const APP_PATHS = [/^index\.html$/, /^chat-tracker\./, /^ios-/, /^package\.json$/, /^capacitor\.config\.json$/, /^assets\//, /^scripts\//, /^update-manifest\.json$/ , /^\.github\/workflows\/build-ipa\.yml$/];
function touchesApp(cmp) {
  return (cmp?.files || []).some(f => APP_PATHS.some(rx => rx.test(f.filename)) && f.filename !== "update-manifest.json");
}

function describeRun(run) {
  if (!run) return "⏳ Ожидание запуска…";
  if (run.status === "completed") {
    return run.conclusion === "success" ? "✅ Сборка завершена успешно"
      : `❌ Сборка завершилась: ${run.conclusion || "неизвестно"}`;
  }
  return run.status === "queued" || run.status === "waiting" ? "⏳ В очереди GitHub Actions" : "🔨 Идёт сборка…";
}

async function sha256OfUrl(url, fetchImpl = fetch) {
  const res = await fetchImpl(url, { headers: { "User-Agent": "GTIphoneXTools-Discord-Bot" }, redirect: "follow" });
  if (!res.ok) throw new Error(`IPA download failed: ${res.status}`);
  const hash = crypto.createHash("sha256");
  let size = 0;
  for await (const chunk of res.body) { hash.update(chunk); size += chunk.length; }
  return { sha256: hash.digest("hex"), size };
}

module.exports = {
  TARGET_REPO, WORKFLOW_FILE, DEFAULT_BRANCH,
  resolveRepo, makeGitHub, normalizeToken, isValidToken, isReleasePublishable, findIpa, findManifestAsset,
  buildNumberFromTag, releaseToRequest, planReleaseIntake, summariseCompare,
  touchesApp, describeRun, sha256OfUrl
};
