"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DATA_DIR = process.env.BOT_DATA_DIR || path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "accounts.json");
const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;
const MAX_BODY = 512 * 1024;
const SESSION_SECRET = process.env.AUTH_SESSION_SECRET;
const registerAttempts = new Map();

fs.mkdirSync(DATA_DIR, { recursive: true });

function load() {
  try {
    const value = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    return {
      users: Array.isArray(value.users) ? value.users : [],
      promos: Array.isArray(value.promos) ? value.promos : [],
      recovery: Array.isArray(value.recovery) ? value.recovery : [],
      vipButtons: Array.isArray(value.vipButtons) ? value.vipButtons : [],
      announcements: Array.isArray(value.announcements) ? value.announcements : [],
      audit: Array.isArray(value.audit) ? value.audit : [],
      attempts: value.attempts && typeof value.attempts === "object" ? value.attempts : {}
    };
  } catch {
    return { users: [], promos: [], recovery: [], vipButtons: [], announcements: [], audit: [], attempts: {} };
  }
}
let db = load();
function save() {
  const temp = DB_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(temp, DB_FILE);
}
function id(prefix) { return prefix + "_" + crypto.randomBytes(9).toString("hex"); }
function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}
function verifyPassword(password, user) {
  const actual = crypto.scryptSync(password, user.salt, 64);
  const expected = Buffer.from(user.passwordHash, "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}
function audit(actor, action, target, details = {}) {
  db.audit.unshift({ id: id("log"), actorId: actor?.id || "system", actorRole: actor?.role || "system", action, targetId: target || null, details, at: new Date().toISOString() });
  db.audit = db.audit.slice(0, 5000);
}
function publicUser(user) {
  return { id: user.id, login: user.login, nickname: user.nickname || null, avatarUrl: user.avatarUrl || null, role: user.role === "player" ? "administrator" : user.role, vipUntil: user.vipUntil || null, usedPromo: user.lastPromoCode || null, createdAt: user.createdAt, passwordSet: !!user.passwordHash, mustChangePassword: !!user.mustChangePassword };
}
function activeVip(user) { return !!user.vipUntil && Date.parse(user.vipUntil) > Date.now(); }
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return body + "." + sig;
}
function readToken(token) {
  if (!token || !SESSION_SECRET) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest();
  let actual;
  try { actual = Buffer.from(signature, "base64url"); } catch { return null; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload.exp < Date.now() || !["google", "password"].includes(payload.auth)) return null;
    return db.users.find(u => u.id === payload.sub) || null;
  } catch { return null; }
}
function send(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "access-control-allow-origin": process.env.APP_ORIGIN || "capacitor://localhost", "access-control-allow-headers": "authorization,content-type", "access-control-allow-methods": "GET,POST,OPTIONS" });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (raw.length > MAX_BODY) { reject(new Error("Слишком большой запрос.")); req.destroy(); }
    });
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error("Некорректный JSON.")); }
    });
    req.on("error", reject);
  });
}
function auth(req) {
  const header = req.headers.authorization || "";
  return readToken(header.startsWith("Bearer ") ? header.slice(7) : "");
}
function requireRole(user, roles) { return !!user && roles.includes(user.role); }
function cleanSecret(v) {
  // Убираем то, что ломает сравнение из-за форматирования: невидимые символы,
  // неразрывные пробелы, «умные» кавычки/тире iOS, внешние кавычки и пробелы.
  let s = String(v ?? "").normalize("NFKC")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff\u00ad]/g, "")
    .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ")
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f\u2033\u00ab\u00bb]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\r\n\t]+/g, " ")
    .trim();
  for (let i = 0; i < 3; i++) {
    if (s.length >= 2 && ((s[0] === '"' && s.endsWith('"')) || (s[0] === "'" && s.endsWith("'")))) s = s.slice(1, -1).trim();
    else break;
  }
  return s;
}
function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function normalizeLogin(v) { return cleanSecret(v).toLowerCase(); }
function validPassword(v) { return typeof v === "string" && v.length >= 12 && v.length <= 200; }
function makeUser({ login, password, nickname, role = "player" }) {
  const secret = hashPassword(password);
  return { id: id("GT"), login, nickname: nickname || null, role, salt: secret.salt, passwordHash: secret.hash, createdAt: new Date().toISOString(), vipUntil: null, failedSeries: 0, lockUntil: null, mustChangePassword: false };
}
if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  console.error("AUTH_SESSION_SECRET is missing or shorter than 32 characters; account API will refuse requests.");
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") { res.writeHead(204, { "access-control-allow-origin": process.env.APP_ORIGIN || "*", "access-control-allow-headers": "authorization,content-type", "access-control-allow-methods": "GET,POST,OPTIONS", "vary": "Origin" }); return res.end(); }
  if (!SESSION_SECRET || SESSION_SECRET.length < 32) return send(res, 503, { error: "Система аккаунтов ещё не настроена сервером." });
  const url = new URL(req.url, "http://localhost");
  const route = url.pathname;
  try {
    const body = ["POST", "PUT", "PATCH"].includes(req.method) ? await readBody(req) : {};
    const user = auth(req);

    if (req.method === "GET" && route === "/api/health") return send(res, 200, { ok: true, service: "GTIphoneXTools accounts" });
    if (req.method === "POST" && route === "/api/auth/google-register") {
      const ip = String(req.socket.remoteAddress || "");
      const nowMs = Date.now();
      const recent = (registerAttempts.get(ip) || []).filter(t => nowMs - t < 600000);
      if (recent.length >= 12) return send(res, 429, { error: "Слишком много попыток Google-входа. Попробуй позже." });
      recent.push(nowMs); registerAttempts.set(ip, recent);
      const credential = String(body.credential || "");
      const nickname = String(body.nickname || "").trim();
      const password = String(body.password || "");
      const requestedRole = String(body.role || "administrator").toLowerCase();
      const roleCode = String(body.roleCode || "");
      if (!credential || credential.length > 12000) return send(res, 400, { error: "Не получен Google ID Token. Повтори вход через Google." });
      const allowedAudiences = [
        "1308266942-p74qq8qiu8rh5i83ihvs7b5rmo0g405h.apps.googleusercontent.com",
        "1308266942-otl82gbe4jfoglce472aqobn0492clbt.apps.googleusercontent.com"
      ];
      let claims;
      try {
        const response = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(credential), { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error("Google token rejected");
        claims = await response.json();
      } catch {
        return send(res, 401, { error: "Google не подтвердил вход. Попробуй ещё раз." });
      }
      if (!allowedAudiences.includes(String(claims.aud || "")) ||
          !["accounts.google.com", "https://accounts.google.com"].includes(String(claims.iss || "")) ||
          Number(claims.exp || 0) * 1000 <= Date.now() ||
          claims.email_verified !== "true" || !claims.sub || !claims.email) {
        return send(res, 401, { error: "Не удалось проверить Google-аккаунт." });
      }
      const googleSub = String(claims.sub);
      const email = String(claims.email).trim().toLowerCase();
      let existing = db.users.find(u => u.googleSub === googleSub);
      // Safe migration: attach Google only when this verified Google email already
      // matches an email stored on the legacy account. Never claim by nickname/login.
      if (!existing) {
        let legacyMatch = db.users.find(u => !u.googleSub && u.email &&
          String(u.email).trim().toLowerCase() === email);
        // Privileged legacy owners can be migrated only through a server-side
        // email allowlist. A shared role code alone can never take over an account.
        if (!legacyMatch) {
          const protectedRole = email === String(process.env.CREATOR_GOOGLE_EMAIL || "").trim().toLowerCase()
            ? "creator"
            : email === String(process.env.DEVELOPER_GOOGLE_EMAIL || "").trim().toLowerCase()
              ? "developer" : null;
          if (protectedRole) {
            const candidates = db.users.filter(u => u.role === protectedRole && !u.googleSub);
            if (candidates.length === 1) legacyMatch = candidates[0];
          }
        }
        if (legacyMatch) {
          legacyMatch.googleSub = googleSub;
          legacyMatch.email = email;
          legacyMatch.googleName = String(claims.name || "").slice(0, 100);
          legacyMatch.lastLoginAt = new Date().toISOString();
          audit(legacyMatch, "google_identity_linked", legacyMatch.id, { email });
          save();
          existing = legacyMatch;
        }
      }
      if (existing) {
        existing.lastLoginAt = new Date().toISOString();
        audit(existing, "google_login", existing.id);
        save();
        const token = sign({ sub: existing.id, auth: "google", exp: Date.now() + SESSION_TTL_MS });
        return send(res, 200, { ok: true, token, user: publicUser(existing), existing: true });
      }
      if (db.users.some(u => String(u.email || "").toLowerCase() === email)) {
        return send(res, 409, { error: "Этот Google email уже связан с другим аккаунтом. Обратись к создателю для безопасной привязки Google." });
      }

      // Google verification alone must NEVER create a new account.
      // Every first-time user must complete nickname + personal password first.
      if (!nickname || !password) {
        return send(res, 200, {
          ok: true,
          needsRegistration: true,
          email,
          googleName: String(claims.name || "").slice(0, 100)
        });
      }

      let role = "player";
      const privilegedRoleRequested = requestedRole === "creator" || requestedRole === "developer";
      if (privilegedRoleRequested) {
        const envName = requestedRole === "creator" ? "CREATOR_REGISTRATION_CODE" : "DEVELOPER_REGISTRATION_CODE";
        const emailEnv = requestedRole === "creator" ? "CREATOR_GOOGLE_EMAIL" : "DEVELOPER_GOOGLE_EMAIL";
        const expectedCode = cleanSecret(process.env[envName]);
        const allowedEmail = String(process.env[emailEnv] || "").trim().toLowerCase();
        if (!expectedCode || !allowedEmail) return send(res, 503, { error: "Привилегированная регистрация не настроена. Требуется серверное подтверждение Google email." });
        if (email !== allowedEmail) return send(res, 403, { error: "Этот Google-аккаунт не имеет права зарегистрировать выбранную роль." });
        if (!roleCode || !safeEqual(cleanSecret(roleCode), expectedCode)) return send(res, 403, { error: "Код регистрации выбранной роли неверный." });
        if (db.users.some(u => u.role === requestedRole)) return send(res, 409, { error: "Аккаунт этой привилегированной роли уже зарегистрирован." });
        role = requestedRole;
      } else if (requestedRole !== "administrator" && requestedRole !== "admin" && requestedRole !== "player") {
        return send(res, 400, { error: "Выбрана недопустимая роль аккаунта." });
      }

      if (nickname && !/^[\p{L}\p{N}]+_[\p{L}\p{N}]+$/u.test(nickname)) {
        return send(res, 400, { error: "Игровой ник должен быть в формате Ник_Фамилия." });
      }
      if (nickname && db.users.some(u => String(u.nickname || "").toLocaleLowerCase() === nickname.toLocaleLowerCase())) {
        return send(res, 409, { error: "Аккаунт с таким игровым ником уже существует. Обратись к создателю для привязки старого аккаунта." });
      }
      if (password && !validPassword(password)) {
        return send(res, 400, { error: "Пароль должен содержать не менее 12 символов." });
      }
      const baseLogin = normalizeLogin(email.split("@")[0]).replace(/[^a-z0-9._-]/g, "").slice(0, 23) || "admin";
      let login = baseLogin;
      while (db.users.some(u => u.login === login)) login = baseLogin.slice(0, 23) + crypto.randomBytes(3).toString("hex");
      // Для администратора Google является единственным способом подтверждения входа.
      // Случайный пароль никогда не возвращается клиенту и не используется как способ входа.
      const serverOnlyPassword = password || crypto.randomBytes(48).toString("base64url");
      const created = makeUser({ login, password: serverOnlyPassword, nickname: nickname || null, role });
      created.email = email;
      created.googleSub = googleSub;
      created.onboardingComplete = true;
      created.googleName = String(claims.name || "").slice(0, 100);
      db.users.push(created);
      audit(created, "google_account_registered", created.id, { email, role: role === "player" ? "administrator" : role });
      save();
      const token = sign({ sub: created.id, auth: "google", exp: Date.now() + SESSION_TTL_MS });
      return send(res, 201, { ok: true, token, user: publicUser(created), existing: false });
    }
    if (req.method === "GET" && route === "/api/auth/registration-status") {
      return send(res, 200, { ok: true, googleRequired: true, roles: ["administrator", "creator", "developer"] });
    }
    if (req.method === "POST" && route === "/api/auth/register-account") {
      return send(res, 410, { error: "Старая регистрация отключена. Используй Google-вход." });
    }
    if (req.method === "POST" && route === "/api/auth/register") {
      return send(res, 410, { error: "Старая регистрация отключена. Используй Google-вход." });
    }
    if (user?.mustChangePassword &&
        !(req.method === "POST" && route === "/api/auth/complete-setup") &&
        !(req.method === "GET" && route === "/api/me")) {
      return send(res, 403, { error: "Сначала заверши настройку аккаунта." });
    }
    if (req.method === "POST" && route === "/api/auth/complete-setup") {
      if (!user || !user.mustChangePassword) return send(res, 403, { error: "Первоначальная настройка уже завершена или не требуется." });
      const nickname = String(body.nickname || "").trim();
      const login = normalizeLogin(body.login);
      const newPassword = body.newPassword;
      const repeatPassword = body.repeatPassword;
      if (!/^[\p{L}\p{N}]+_[\p{L}\p{N}]+$/u.test(nickname)) return send(res, 400, { error: "Ник должен быть в формате Ник_Фамилия." });
      if (!/^[a-z0-9._-]{4,32}$/.test(login)) return send(res, 400, { error: "Логин: 4–32 символа латиницей, цифрами, точкой, дефисом или подчёркиванием." });
      if (!validPassword(newPassword)) return send(res, 400, { error: "Новый пароль должен содержать не менее 12 символов." });
      if (newPassword !== repeatPassword) return send(res, 400, { error: "Новые пароли не совпадают." });
      if (db.users.some(u => u.id !== user.id && u.login === login)) return send(res, 409, { error: "Такой логин уже занят. Придумай другой." });
      const secret = hashPassword(newPassword);
      user.nickname = nickname;
      user.login = login;
      user.salt = secret.salt;
      user.passwordHash = secret.hash;
      user.mustChangePassword = false;
      user.onboardingComplete = true;
      audit(user, "first_login_setup_completed", user.id, { role: user.role });
      save();
      return send(res, 200, { ok: true, user: publicUser(user) });
    }
    if (req.method === "POST" && route === "/api/auth/login") {
      const nickname = cleanSecret(body.nickname || "");
      const password = typeof body.password === "string" ? body.password : "";
      if (!nickname || !password || password.length > 200) {
        return send(res, 400, { error: "Введи игровой никнейм и пароль." });
      }
      const account = db.users.find(u =>
        String(u.nickname || "").trim().toLocaleLowerCase() === nickname.toLocaleLowerCase()
      );
      // Одинаковый ответ для неизвестного ника и неверного пароля.
      if (!account || !account.passwordHash || !account.salt) {
        return send(res, 401, { error: "Неверный никнейм или пароль." });
      }
      if (account.lockUntil && Date.parse(account.lockUntil) > Date.now()) {
        return send(res, 429, { error: "Слишком много неудачных попыток. Попробуй позже." });
      }
      let passwordMatches = false;
      try { passwordMatches = verifyPassword(password, account); } catch { passwordMatches = false; }
      if (!passwordMatches) {
        account.failedSeries = Number(account.failedSeries || 0) + 1;
        if (account.failedSeries >= 5) {
          account.lockUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
          account.failedSeries = 0;
        }
        audit(null, "password_login_failed", account.id);
        save();
        return send(res, 401, { error: "Неверный никнейм или пароль." });
      }
      account.failedSeries = 0;
      account.lockUntil = null;
      account.lastLoginAt = new Date().toISOString();
      audit(account, "password_login", account.id);
      save();
      const token = sign({ sub: account.id, auth: "password", exp: Date.now() + SESSION_TTL_MS });
      return send(res, 200, { ok: true, token, user: publicUser(account) });
    }
    if (req.method === "GET" && route === "/api/me") {
      if (!user) return send(res, 401, { error: "Требуется вход." });
      return send(res, 200, { user: { ...publicUser(user), vipActive: activeVip(user) } });
    }
    if (req.method === "POST" && route === "/api/profile/avatar") {
      if (!user) return send(res, 401, { error: "Требуется вход." });
      const now = Date.now();
      if (user.avatarChangedAt && now - Date.parse(user.avatarChangedAt) < 86400000) {
        const nextAt = new Date(Date.parse(user.avatarChangedAt) + 86400000).toISOString();
        return send(res, 429, { error: "Аватар можно менять один раз в сутки.", nextChangeAt: nextAt });
      }
      const imageData = String(body.imageData || "");
      const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(imageData);
      if (!match) return send(res, 400, { error: "Выбери изображение JPG, PNG или WEBP из галереи." });
      const imageBytes = Buffer.from(match[2], "base64");
      if (!imageBytes.length || imageBytes.length > 256 * 1024) return send(res, 413, { error: "После сжатия фотография должна быть не больше 256 КБ." });
      user.avatarUrl = imageData;
      user.avatarChangedAt = new Date(now).toISOString();
      audit(user, "avatar_changed", user.id, { mimeType: "image/" + match[1], bytes: imageBytes.length });
      save();
      return send(res, 200, { avatarUrl: user.avatarUrl, nextChangeAt: new Date(now + 86400000).toISOString() });
    }
    if (req.method === "POST" && route === "/api/profile/nickname") {
      if (!user) return send(res, 401, { error: "Требуется вход." });
      const nickname = String(body.nickname || "").trim();
      if (!/^[\p{L}\p{N}]+_[\p{L}\p{N}]+$/u.test(nickname)) return send(res, 400, { error: "Ник должен быть в формате Ник_Фамилия." });
      const previous = user.nickname || null;
      user.nickname = nickname;
      audit(user, "nickname_changed_self", user.id, { previous, nickname });
      save();
      return send(res, 200, { user: publicUser(user) });
    }
    if (req.method === "POST" && route === "/api/auth/change-password") {
      if (!user) return send(res, 401, { error: "Требуется вход." });
      if (!validPassword(body.password)) return send(res, 400, { error: "Новый пароль должен содержать не менее 12 символов." });
      const secret = hashPassword(body.password); user.salt = secret.salt; user.passwordHash = secret.hash; user.mustChangePassword = false;
      audit(user, "password_changed", user.id); save(); return send(res, 200, { ok: true });
    }
    if (req.method === "POST" && route === "/api/recovery/request") {
      const nickname = String(body.nickname || "").trim();
      const accountId = String(body.accountId || "").trim();
      const target = db.users.find(u => u.role === "player" && u.id === accountId && u.nickname === nickname);
      if (!target) return send(res, 404, { error: "Аккаунт с таким игровым ником и ID не найден." });
      if (db.recovery.some(r => r.userId === target.id && r.status === "pending")) return send(res, 409, { error: "Для этого аккаунта уже есть запрос на проверку." });
      const request = { id: id("REC"), userId: target.id, nickname: target.nickname, note: String(body.note || "").slice(0, 500), status: "pending", createdAt: new Date().toISOString() };
      db.recovery.unshift(request); audit(null, "recovery_requested", target.id); save(); return send(res, 201, { requestId: request.id });
    }
    if (req.method === "POST" && route === "/api/recovery/reset") {
      const token = String(body.resetToken || "");
      const password = body.password;
      if (!token || !validPassword(password)) return send(res, 400, { error: "Неверный код восстановления или новый пароль." });
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      const request = db.recovery.find(r => r.status === "approved" && r.userId && r.resetTokenHash === tokenHash);
      if (!request) return send(res, 400, { error: "Неверный код восстановления." });
      const target = db.users.find(u => u.id === request.userId);
      if (!target) return send(res, 404, { error: "Аккаунт не найден." });
      const secret = hashPassword(password); target.salt = secret.salt; target.passwordHash = secret.hash;
      request.status = "completed"; request.completedAt = new Date().toISOString(); request.resetTokenHash = null;
      audit(target, "password_recovered", target.id); save();
      return send(res, 200, { ok: true });
    }
    if (req.method === "POST" && route === "/api/promos/redeem") {
      if (!user) return send(res, 401, { error: "Требуется вход." });
      const code = String(body.code || "").trim().toUpperCase();
      const promo = db.promos.find(p => p.code === code && p.enabled);
      if (!promo || Date.parse(promo.expiresAt) <= Date.now() || promo.activations.length >= promo.maxActivations || promo.activations.some(a => a.userId === user.id)) return send(res, 400, { error: "Промокод недействителен, истёк или уже использован." });
      promo.activations.push({ userId: user.id, at: new Date().toISOString() });
      const currentVipEnd = user.vipUntil && Date.parse(user.vipUntil) > Date.now() ? Date.parse(user.vipUntil) : Date.now();
      user.vipUntil = new Date(currentVipEnd + promo.vipDays * 86400000).toISOString();
      user.lastPromoCode = code;
      audit(user, "promo_redeemed", promo.id, { code, vipDays: promo.vipDays }); save();
      return send(res, 200, { ok: true, vipUntil: user.vipUntil, vipActive: activeVip(user) });
    }
    if (req.method === "GET" && route === "/api/promos/available") {
      const promos = db.promos
        .filter(p => p.enabled && Date.parse(p.expiresAt) > Date.now() && p.activations.length < p.maxActivations)
        .filter(p => !user || !p.activations.some(a => a.userId === user.id))
        .map(p => ({
          code: p.code,
          vipDays: p.vipDays,
          expiresAt: p.expiresAt,
          remainingActivations: Math.max(0, p.maxActivations - p.activations.length)
        }));
      return send(res, 200, { promos });
    }
    if (req.method === "GET" && route === "/api/creator/accounts") {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      const accounts = db.users.map(u => ({
        id: u.id,
        nickname: u.nickname || null,
        login: u.login,
        avatarUrl: u.avatarUrl || null,
        role: u.role,
        vipActive: activeVip(u),
        vipUntil: u.vipUntil || null,
        createdAt: u.createdAt || null
      })).sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
      return send(res, 200, { accounts });
    }
    if (req.method === "GET" && route === "/api/creator/players") {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      return send(res, 200, { players: db.users.filter(u => u.role === "player").map(u => ({ ...publicUser(u), vipActive: activeVip(u), lastLoginAt: u.lastLoginAt || null })) });
    }
    if (req.method === "POST" && route === "/api/creator/promos") {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      const code = String(body.code || "").trim().toUpperCase();
      const vipDays = Number(body.vipDays), maxActivations = Number(body.maxActivations), expiresAt = new Date(body.expiresAt).toISOString();
      if (!/^[A-Z0-9_-]{4,32}$/.test(code) || !Number.isInteger(vipDays) || vipDays < 1 || vipDays > 3650 || !Number.isInteger(maxActivations) || maxActivations < 1 || maxActivations > 100000 || Date.parse(expiresAt) <= Date.now()) return send(res, 400, { error: "Проверь код, срок действия, дни VIP и лимит активаций." });
      if (db.promos.some(p => p.code === code)) return send(res, 409, { error: "Такой промокод уже существует." });
      const promo = { id: id("PROMO"), code, vipDays, maxActivations, expiresAt, enabled: true, createdAt: new Date().toISOString(), activations: [] };
      db.promos.unshift(promo); audit(user, "promo_created", promo.id, { code, vipDays, maxActivations, expiresAt }); save();
      return send(res, 201, { promo: { ...promo, activations: undefined } });
    }
    if (req.method === "GET" && route === "/api/creator/promos") {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      return send(res, 200, { promos: db.promos });
    }
    if (req.method === "POST" && route.startsWith("/api/creator/promos/") && route.endsWith("/disable")) {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      const promo = db.promos.find(p => p.id === route.split("/")[4]);
      if (!promo) return send(res, 404, { error: "Промокод не найден." });
      promo.enabled = false; audit(user, "promo_disabled", promo.id); save(); return send(res, 200, { ok: true });
    }
    if (req.method === "POST" && route.startsWith("/api/creator/players/") && route.endsWith("/nickname")) {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      const target = db.users.find(u => u.id === route.split("/")[4] && u.role === "player");
      const nickname = String(body.nickname || "").trim();
      if (!target) return send(res, 404, { error: "Игрок не найден." });
      if (!/^[\p{L}\p{N}]+_[\p{L}\p{N}]+$/u.test(nickname)) return send(res, 400, { error: "Ник должен быть в формате Ник_Фамилия." });
      const previous = target.nickname; target.nickname = nickname; audit(user, "nickname_changed", target.id, { previous, nickname }); save(); return send(res, 200, { user: publicUser(target) });
    }
    if (req.method === "POST" && route.startsWith("/api/creator/players/") && route.endsWith("/vip")) {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      const target = db.users.find(u => u.id === route.split("/")[4] && u.role === "player");
      const days = Number(body.days);
      if (!target) return send(res, 404, { error: "Игрок не найден." });
      if (!Number.isInteger(days) || days < 0 || days > 3650) return send(res, 400, { error: "Укажи срок VIP в днях (0 — снять VIP)." });
      target.vipUntil = days === 0 ? null : new Date(Math.max(Date.now(), Date.parse(target.vipUntil || 0)) + days * 86400000).toISOString();
      audit(user, days ? "vip_granted" : "vip_removed", target.id, { days }); save(); return send(res, 200, { vipUntil: target.vipUntil });
    }
    if (req.method === "GET" && route === "/api/creator/recovery") {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      return send(res, 200, { requests: db.recovery });
    }
    if (req.method === "POST" && route.startsWith("/api/creator/recovery/")) {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      const request = db.recovery.find(r => r.id === route.split("/")[4]);
      if (!request || request.status !== "pending") return send(res, 404, { error: "Запрос не найден или уже обработан." });
      request.status = body.approve === true ? "approved" : "rejected"; request.reviewedAt = new Date().toISOString(); request.reviewedBy = user.id;
      let resetToken = null;
      if (request.status === "approved") { resetToken = crypto.randomBytes(24).toString("base64url"); request.resetTokenHash = crypto.createHash("sha256").update(resetToken).digest("hex"); request.resetTokenIssuedAt = new Date().toISOString(); }
      audit(user, "recovery_" + request.status, request.userId); save(); return send(res, 200, { status: request.status, resetToken });
    }
    if (req.method === "GET" && route === "/api/vip/buttons") {
      if (!user) return send(res, 401, { error: "Требуется вход." });
      return send(res, 200, { buttons: activeVip(user) ? db.vipButtons.filter(b => b.enabled) : [] });
    }
    if (req.method === "GET" && route === "/api/creator/vip-buttons") {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      return send(res, 200, { buttons: db.vipButtons });
    }
    if (req.method === "POST" && route === "/api/creator/vip-buttons") {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      const title = String(body.title || "").trim().slice(0, 60);
      const icon = String(body.icon || "⭐").trim().slice(0, 8);
      const description = String(body.description || "").trim().slice(0, 180);
      const actionKey = String(body.actionKey || "").trim();
      if (!title || !description || !/^[a-z0-9_-]{2,40}$/.test(actionKey)) return send(res, 400, { error: "Укажи название, описание и системный ключ действия (его реализация добавляется через GitHub)." });
      const button = { id: id("VIPBTN"), title, icon, description, actionKey, enabled: true, createdAt: new Date().toISOString() };
      db.vipButtons.unshift(button); audit(user, "vip_button_created", button.id, { title, actionKey }); save();
      return send(res, 201, { button });
    }
    if (req.method === "POST" && route.startsWith("/api/creator/vip-buttons/") && route.endsWith("/disable")) {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      const button = db.vipButtons.find(b => b.id === route.split("/")[4]);
      if (!button) return send(res, 404, { error: "VIP-кнопка не найдена." });
      button.enabled = false; audit(user, "vip_button_disabled", button.id); save(); return send(res, 200, { ok: true });
    }
    if (req.method === "GET" && route === "/api/announcements") {
      return send(res, 200, { announcements: db.announcements.filter(a => a.published).slice(0, 100) });
    }
    if (req.method === "POST" && route === "/api/creator/announcements") {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      const title = String(body.title || "").trim().slice(0, 100);
      const message = String(body.message || "").trim().slice(0, 4000);
      if (!title || !message) return send(res, 400, { error: "Заполни заголовок и текст объявления." });
      const announcement = { id: id("NEWS"), title, message, published: true, createdAt: new Date().toISOString(), createdBy: user.id };
      db.announcements.unshift(announcement); audit(user, "announcement_published", announcement.id); save();
      return send(res, 201, { announcement });
    }
    if (req.method === "POST" && route.startsWith("/api/creator/announcements/") && route.endsWith("/delete")) {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      const announcementId = route.split("/")[4];
      const index = db.announcements.findIndex(a => a.id === announcementId);
      if (index < 0) return send(res, 404, { error: "Объявление не найдено." });
      const [removed] = db.announcements.splice(index, 1);
      audit(user, "announcement_deleted", removed.id, { title: removed.title });
      save();
      return send(res, 200, { ok: true });
    }
    if (req.method === "GET" && route === "/api/creator/audit") {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      return send(res, 200, { entries: db.audit.slice(0, 500) });
    }
    if (req.method === "GET" && route === "/api/creator/login-attempts") {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Доступ только создателю." });
      return send(res, 200, { entries: db.audit.filter(a => a.action === "failed_login").slice(0, 500) });
    }
    if (req.method === "GET" && route === "/api/developer/accounts") {
      return send(res, 403, { error: "Список аккаунтов доступен только создателю." });
    }
    if (req.method === "POST" && route.startsWith("/api/developer/accounts/") && route.endsWith("/delete")) {
      return send(res, 403, { error: "Удалять аккаунты может только создатель." });
    }
    if (req.method === "POST" && route.startsWith("/api/creator/accounts/") && route.endsWith("/delete")) {
      if (!requireRole(user, ["creator"])) return send(res, 403, { error: "Удалять аккаунты может только создатель." });
      const targetId = route.split("/")[4];
      if (!targetId || targetId === user.id) return send(res, 400, { error: "Нельзя удалить собственный аккаунт создателя." });
      const index = db.users.findIndex(u => u.id === targetId);
      if (index < 0) return send(res, 404, { error: "Аккаунт не найден." });
      const target = db.users[index];
      if (target.role === "creator") return send(res, 403, { error: "Единственный аккаунт создателя защищён от удаления." });
      db.users.splice(index, 1);
      db.recovery = db.recovery.filter(item => item.userId !== targetId);
      db.promos.forEach(promo => { if (Array.isArray(promo.activations)) promo.activations = promo.activations.filter(item => item.userId !== targetId); });
      audit(user, "account_deleted", targetId, { nickname: target.nickname || null, login: target.login, role: target.role });
      save();
      return send(res, 200, { ok: true, deletedId: targetId });
    }
    if (req.method === "GET" && route === "/api/developer/status") {
      if (!requireRole(user, ["developer", "creator"])) return send(res, 403, { error: "Доступ только разработчику." });
      return send(res, 200, { app: "GTiPhoneXTools", api: "online", uptimeSeconds: Math.floor(process.uptime()), version: process.env.APP_VERSION || "unreleased", node: process.version, storage: "persistent-json" });
    }
    return send(res, 404, { error: "Маршрут не найден." });
  } catch (error) {
    console.error("Account API error:", error);
    return send(res, 400, { error: error.message || "Ошибка запроса." });
  }
});
server.listen(PORT, "0.0.0.0", () => console.log("GTIphoneXTools account API listening on " + PORT));
module.exports = server;
