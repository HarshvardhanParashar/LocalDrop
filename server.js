require("dotenv").config();
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { MongoClient, GridFSBucket, ObjectId } = require("mongodb");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const bcrypt = require("bcryptjs");

const PORT = Number(process.env.PORT || 4173);
const DB_NAME = process.env.MONGODB_DB || "localdrop";
const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/$/, "");
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "";
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || "";
const HISTORY_MS = 2 * 60 * 60 * 1000;
const QUEUE_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FILE_SIZE = 8 * 1024 ** 3;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

if (!process.env.MONGODB_URI || !SESSION_SECRET || SESSION_SECRET.length < 32) {
  console.error(
    "Set MONGODB_URI and a SESSION_SECRET of at least 32 characters in .env, then restart LocalDrop.",
  );
  process.exit(1);
}
const client = new MongoClient(process.env.MONGODB_URI);
let users;
let sessions;
let devices;
let transfers;
let fileBucket;
const deleteStoredFile = async (item) => {
  if (!item?.fileId || !fileBucket) return;
  await fileBucket.delete(new ObjectId(item.fileId));
};

const sendJson = (res, status, value, extra = {}) => {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extra,
  });
  res.end(JSON.stringify(value));
};
const safeName = (name) =>
  path
    .basename(String(name || "file").replace(/[\\/\0]/g, "_"))
    .replace(/[<>:"|?*]/g, "_")
    .slice(0, 180) || "file";
const safeLabel = (name) =>
  String(name || "Device")
    .replace(/[<>\r\n]/g, "")
    .trim()
    .slice(0, 48) || "Device";
const idString = (id) => String(id);
function cookies(req) {
  const result = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0)
      result[part.slice(0, index).trim()] = decodeURIComponent(
        part.slice(index + 1).trim(),
      );
  }
  return result;
}
function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body, "utf8") > limit) {
        const error = new Error("Request is too large.");
        error.status = 413;
        reject(error);
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        const error = new Error("Invalid request body.");
        error.status = 400;
        reject(error);
      }
    });
    req.on("error", reject);
  });
}
const hashToken = (token) =>
  crypto.createHmac("sha256", SESSION_SECRET).update(token).digest("hex");
async function authUser(req) {
  const authorization = String(req.headers.authorization || "");
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : cookies(req).localdrop_session;
  if (!token) return null;
  const session = await sessions.findOne({
    tokenHash: hashToken(token),
    expiresAt: { $gt: new Date() },
  });
  if (!session) return null;
  return users.findOne({ _id: session.userId });
}
function cookieOptions(req, maxAge) {
  const secure = Boolean(
    PUBLIC_URL.startsWith("https://") || req.socket.encrypted,
  );
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}
async function createSession(req, res, user, extraCookies = []) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await sessions.insertOne({
    tokenHash: hashToken(token),
    userId: user._id,
    createdAt: new Date(),
    expiresAt,
  });
  res.setHeader("Set-Cookie", [
    ...extraCookies,
    `localdrop_session=${token}; ${cookieOptions(req, SESSION_MS / 1000)}`,
  ]);
  return token;
}
async function requireUser(req, res) {
  const user = await authUser(req);
  if (!user) {
    sendJson(res, 401, { error: "Sign in to continue." });
    return null;
  }
  return user;
}
function localInterfaces() {
  return Object.entries(os.networkInterfaces())
    .flatMap(([name, addresses]) =>
      (addresses || [])
        .filter((x) => x && x.family === "IPv4" && !x.internal)
        .map((x) => ({ name, address: x.address })),
    )
    .sort(
      (a, b) =>
        (/wi-?fi|wlan|wireless/i.test(a.name) ? 0 : 1) -
        (/wi-?fi|wlan|wireless/i.test(b.name) ? 0 : 1),
    );
}
function serveStatic(req, res, url) {
  if (url.pathname === "/login" || url.pathname === "/login.html")
    url.pathname = "/login.html";
  const name =
    url.pathname === "/" ? "index.html" : path.basename(url.pathname);
  const target = path.join(__dirname, "public", name);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    res.writeHead(404);
    return res.end("Not found");
  }
  res.writeHead(200, {
    "Content-Type": MIME[path.extname(target)] || "application/octet-stream",
    "Cache-Control": "no-cache",
  });
  fs.createReadStream(target).pipe(res);
}
function currentDeviceId(req) {
  return String(req.headers["x-device-id"] || "");
}
async function getCurrentDevice(req, user) {
  const id = currentDeviceId(req);
  if (!id) return null;
  return devices.findOne({ _id: id, userId: user._id });
}
function authRateLimit(map, key, max, interval) {
  const now = Date.now();
  const record = map.get(key);
  if (!record || record.until <= now) {
    map.set(key, { count: 1, until: now + interval });
    return true;
  }
  record.count += 1;
  return record.count <= max;
}
const loginAttempts = new Map();
const GOOGLE_STATE_COOKIE = "localdrop_google_state";
const GOOGLE_VERIFIER_COOKIE = "localdrop_google_verifier";

function googleRedirectUri(req) {
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) return null;
  if (PUBLIC_URL) {
    try {
      const publicUrl = new URL(PUBLIC_URL);
      if (publicUrl.protocol !== "https:") return null;
      return new URL("/auth/google/callback", publicUrl).toString();
    } catch {
      return null;
    }
  }
  let hostname;
  try {
    hostname = new URL(`http://${req.headers.host || "localhost"}`).hostname;
  } catch {
    return null;
  }
  if (!["localhost", "127.0.0.1", "::1"].includes(hostname)) return null;
  return `http://localhost:${PORT}/auth/google/callback`;
}

function googleStateCookies(req, maxAge) {
  return [
    `${GOOGLE_STATE_COOKIE}=; ${cookieOptions(req, maxAge)}`,
    `${GOOGLE_VERIFIER_COOKIE}=; ${cookieOptions(req, maxAge)}`,
  ];
}

function redirectGoogleError(req, res, reason) {
  res.writeHead(302, {
    Location: `/login?google=${encodeURIComponent(reason)}`,
    "Set-Cookie": googleStateCookies(req, 0),
  });
  res.end();
}

async function startGoogleSignIn(req, res) {
  const redirectUri = googleRedirectUri(req);
  if (!redirectUri) return redirectGoogleError(req, res, "not-configured");

  const state = crypto.randomBytes(32).toString("base64url");
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  const authorizationUrl = new URL(
    "https://accounts.google.com/o/oauth2/v2/auth",
  );
  authorizationUrl.search = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();

  res.writeHead(302, {
    Location: authorizationUrl.toString(),
    "Set-Cookie": [
      `${GOOGLE_STATE_COOKIE}=${state}; ${cookieOptions(req, 600)}`,
      `${GOOGLE_VERIFIER_COOKIE}=${verifier}; ${cookieOptions(req, 600)}`,
    ],
  });
  res.end();
}

async function finishGoogleSignIn(req, res, url) {
  const requestCookies = cookies(req);
  const state = url.searchParams.get("state") || "";
  const savedState = requestCookies[GOOGLE_STATE_COOKIE] || "";
  const verifier = requestCookies[GOOGLE_VERIFIER_COOKIE] || "";
  const stateBytes = Buffer.from(state);
  const savedStateBytes = Buffer.from(savedState);
  if (
    !state ||
    !savedState ||
    !verifier ||
    stateBytes.length !== savedStateBytes.length ||
    !crypto.timingSafeEqual(stateBytes, savedStateBytes)
  ) {
    return redirectGoogleError(req, res, "invalid-state");
  }
  if (url.searchParams.has("error"))
    return redirectGoogleError(req, res, "cancelled");

  const code = url.searchParams.get("code");
  const redirectUri = googleRedirectUri(req);
  if (!code || !redirectUri)
    return redirectGoogleError(req, res, "not-configured");

  res.setHeader("Set-Cookie", googleStateCookies(req, 0));
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const tokenValue = await tokenResponse.json();
  if (!tokenResponse.ok || typeof tokenValue.access_token !== "string") {
    throw new Error(`Google token exchange failed (${tokenResponse.status}).`);
  }

  const profileResponse = await fetch(
    "https://openidconnect.googleapis.com/v1/userinfo",
    {
      headers: { Authorization: `Bearer ${tokenValue.access_token}` },
      signal: AbortSignal.timeout(10000),
    },
  );
  const profile = await profileResponse.json();
  if (!profileResponse.ok) {
    throw new Error(
      `Google profile request failed (${profileResponse.status}).`,
    );
  }
  if (
    typeof profile.sub !== "string" ||
    typeof profile.email !== "string" ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email.trim()) ||
    profile.email_verified !== true
  ) {
    return redirectGoogleError(req, res, "unverified");
  }

  let user = await users.findOne({ googleSub: profile.sub });
  const email = profile.email.trim().toLowerCase();
  if (!user) {
    user = await users.findOne({ email });
    if (user) {
      if (user.googleSub && user.googleSub !== profile.sub) {
        return redirectGoogleError(req, res, "account-conflict");
      }
      try {
        await users.updateOne(
          {
            _id: user._id,
            $or: [
              { googleSub: { $exists: false } },
              { googleSub: profile.sub },
            ],
          },
          { $set: { googleSub: profile.sub } },
        );
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
      user = await users.findOne({ _id: user._id });
      if (!user || user.googleSub !== profile.sub) {
        return redirectGoogleError(req, res, "account-conflict");
      }
    } else {
      try {
        const result = await users.insertOne({
          email,
          googleSub: profile.sub,
          createdAt: new Date(),
        });
        user = await users.findOne({ _id: result.insertedId });
      } catch (error) {
        if (error.code !== 11000) throw error;
        user = await users.findOne({ googleSub: profile.sub });
        if (!user) return redirectGoogleError(req, res, "account-conflict");
      }
    }
  }
  if (!user)
    throw new Error("Google sign-in could not load the LocalDrop account.");

  await createSession(req, res, user, googleStateCookies(req, 0));
  res.writeHead(302, { Location: "/" });
  res.end();
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (req.method === "GET" && url.pathname === "/auth/google")
    return startGoogleSignIn(req, res);
  if (req.method === "GET" && url.pathname === "/auth/google/callback")
    return finishGoogleSignIn(req, res, url);
  if (req.method === "GET" && url.pathname === "/api/auth/google/status") {
    return sendJson(res, 200, { enabled: Boolean(googleRedirectUri(req)) });
  }
  if (!url.pathname.startsWith("/api/")) return serveStatic(req, res, url);

  if (req.method === "POST" && url.pathname === "/api/register") {
    const ip = req.socket.remoteAddress || "unknown";
    if (!authRateLimit(loginAttempts, `register:${ip}`, 8, 15 * 60_000))
      return sendJson(res, 429, {
        error: "Too many account attempts. Wait 15 minutes and try again.",
      });
    const value = await readJson(req, 16 * 1024);
    const email = String(value.email || "")
      .trim()
      .toLowerCase();
    const password = String(value.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return sendJson(res, 400, { error: "Enter a valid email address." });
    if (password.length < 8 || password.length > 200)
      return sendJson(res, 400, {
        error: "Password must be 8–200 characters.",
      });
    const passwordHash = await bcrypt.hash(password, 12);
    try {
      const result = await users.insertOne({
        email,
        passwordHash,
        createdAt: new Date(),
      });
      const user = { _id: result.insertedId, email };
      const token = await createSession(req, res, user);
      return sendJson(res, 201, {
        user: { id: idString(user._id), email: user.email },
        ...(req.headers["x-localdrop-client"] === "mobile" ? { token } : {}),
      });
    } catch (error) {
      if (error.code === 11000)
        return sendJson(res, 409, {
          error: "An account with this email already exists.",
        });
      throw error;
    }
  }
  if (req.method === "POST" && url.pathname === "/api/login") {
    const ip = req.socket.remoteAddress || "unknown";
    if (!authRateLimit(loginAttempts, `login:${ip}`, 12, 15 * 60_000))
      return sendJson(res, 429, {
        error: "Too many sign-in attempts. Wait 15 minutes and try again.",
      });
    const value = await readJson(req, 16 * 1024);
    const email = String(value.email || "")
      .trim()
      .toLowerCase();
    const password = String(value.password || "");
    const user = await users.findOne({ email });
    if (
      !user ||
      !user.passwordHash ||
      !(await bcrypt.compare(password, user.passwordHash))
    )
      return sendJson(res, 401, { error: "Email or password is incorrect." });
    const token = await createSession(req, res, user);
    return sendJson(res, 200, {
      user: { id: idString(user._id), email: user.email },
      ...(req.headers["x-localdrop-client"] === "mobile" ? { token } : {}),
    });
  }
  if (req.method === "POST" && url.pathname === "/api/logout") {
    const token = cookies(req).localdrop_session;
    if (token) await sessions.deleteOne({ tokenHash: hashToken(token) });
    return sendJson(
      res,
      200,
      { signedOut: true },
      { "Set-Cookie": `localdrop_session=; ${cookieOptions(req, 0)}` },
    );
  }

  const user = await requireUser(req, res);
  if (!user) return;
  if (req.method === "GET" && url.pathname === "/api/me")
    return sendJson(res, 200, {
      user: { id: idString(user._id), email: user.email },
    });
  if (req.method === "GET" && url.pathname === "/api/info")
    return sendJson(res, 200, {
      interfaces: localInterfaces(),
      port: PORT,
      baseUrl: PUBLIC_URL || null,
    });

  if (req.method === "POST" && url.pathname === "/api/devices/ensure") {
    const value = await readJson(req, 8 * 1024);
    const requestedId = String(value.id || "");
    let device = requestedId
      ? await devices.findOne({ _id: requestedId, userId: user._id })
      : null;
    if (!device) {
      device = {
        _id: crypto.randomUUID(),
        userId: user._id,
        name: safeLabel(value.name || "My device"),
        createdAt: new Date(),
      };
      await devices.insertOne(device);
    }
    return sendJson(res, 200, { id: device._id });
  }
  if (req.method === "GET" && url.pathname === "/api/devices") {
    const list = await devices
      .find({ userId: user._id })
      .sort({ createdAt: 1 })
      .toArray();
    return sendJson(res, 200, {
      current: currentDeviceId(req),
      canManage: true,
      devices: list.map((d) => ({
        id: d._id,
        name: d.name,
        added: d.createdAt,
      })),
    });
  }
  if (req.method === "DELETE" && url.pathname.startsWith("/api/devices/")) {
    const id = decodeURIComponent(url.pathname.slice("/api/devices/".length));
    if (!id || id === currentDeviceId(req))
      return sendJson(res, 400, {
        error: "You cannot remove this browser from itself.",
      });
    const device = await devices.findOne({ _id: id, userId: user._id });
    if (!device)
      return sendJson(res, 404, { error: "Device not found in this account." });
    const pending = await transfers
      .find({ userId: user._id, to: id, status: "queued" })
      .toArray();
    for (const item of pending) await deleteStoredFile(item).catch(() => {});
    await transfers.deleteMany({ userId: user._id, to: id, status: "queued" });
    await devices.deleteOne({ _id: id, userId: user._id });
    return sendJson(res, 200, { removed: true });
  }
  if (req.method === "GET" && url.pathname === "/api/files") {
    const now = new Date();
    const expired = await transfers
      .find({ userId: user._id, status: "history", expiresAt: { $lte: now } })
      .toArray();
    for (const item of expired) await deleteStoredFile(item).catch(() => {});
    if (expired.length)
      await transfers.deleteMany({
        _id: { $in: expired.map((x) => x._id) },
        userId: user._id,
      });
    const files = await transfers
      .find({ userId: user._id, status: "history" })
      .sort({ createdAt: -1 })
      .toArray();
    return sendJson(res, 200, {
      files: files.map((f) => ({
        id: f._id,
        kind: f.kind,
        name: f.name,
        text: f.text,
        from: f.from,
        size: f.size || 0,
        modified: f.createdAt.getTime(),
      })),
    });
  }
  if (req.method === "POST" && url.pathname === "/api/text") {
    const value = await readJson(req, 300 * 1024);
    const text = String(value.text || "").trim();
    if (!text) return sendJson(res, 400, { error: "Write a message first." });
    if (Buffer.byteLength(text, "utf8") > 256 * 1024)
      return sendJson(res, 413, {
        error: "Text is too long (256 KB maximum).",
      });
    const createdAt = new Date();
    await transfers.insertOne({
      _id: crypto.randomUUID(),
      userId: user._id,
      ownerDeviceId: currentDeviceId(req),
      kind: "text",
      name: "Shared text",
      text,
      from: safeLabel(value.from || "Device"),
      size: Buffer.byteLength(text, "utf8"),
      status: "history",
      createdAt,
      expiresAt: new Date(createdAt.getTime() + HISTORY_MS),
    });
    return sendJson(res, 201, { sent: true });
  }
  if (
    req.method === "POST" &&
    (url.pathname === "/api/upload" || url.pathname === "/api/deliver")
  ) {
    const to =
      url.pathname === "/api/deliver"
        ? String(url.searchParams.get("to") || "")
        : "";
    if (to) {
      const recipient = await devices.findOne({ _id: to, userId: user._id });
      if (!recipient)
        return sendJson(res, 404, {
          error: "Choose a device in this account.",
        });
      if (to === currentDeviceId(req))
        return sendJson(res, 400, {
          error: "Choose another device to receive this file.",
        });
    }
    const name = safeName(url.searchParams.get("name"));
    const id = crypto.randomUUID();
    let bytes = 0;
    let tooLarge = false;
    const meter = new Transform({ transform(chunk, encoding, callback) {
      bytes += chunk.length;
      if (bytes > MAX_FILE_SIZE) { tooLarge = true; callback(new Error("File exceeds the 8 GB limit.")); }
      else callback(null, chunk);
    } });
    const fileId = new ObjectId();
    const upload = fileBucket.openUploadStream(name, { _id: fileId, metadata: { userId: idString(user._id), transferId: id } });
    try {
      await pipeline(req, meter, upload);
      const createdAt = new Date(); const status = to ? "queued" : "history";
      await transfers.insertOne({ _id: id, fileId: fileId.toHexString(), userId: user._id, ownerDeviceId: currentDeviceId(req), to, kind: "file", name, size: bytes, from: safeLabel(url.searchParams.get("from") || "Device"), status, createdAt, expiresAt: new Date(createdAt.getTime() + (to ? QUEUE_MS : HISTORY_MS)) });
      return sendJson(res, 201, { id, name, size: bytes, status, expiresIn: to ? QUEUE_MS : HISTORY_MS });
    } catch (error) {
      await fileBucket.delete(fileId).catch(() => {});
      return sendJson(res, tooLarge ? 413 : 502, { error: tooLarge ? "File exceeds the 8 GB limit." : `MongoDB file upload failed: ${error.message}` });
    }
  }
  if (req.method === "GET" && url.pathname === "/api/inbox") {
    const device = await getCurrentDevice(req, user);
    if (!device)
      return sendJson(res, 400, {
        error: "This browser is not registered. Refresh the page.",
      });
    const deliveries = await transfers
      .find({
        userId: user._id,
        to: device._id,
        status: "queued",
        expiresAt: { $gt: new Date() },
      })
      .sort({ createdAt: 1 })
      .toArray();
    return sendJson(res, 200, {
      deliveries: deliveries.map((d) => ({
        id: d._id,
        name: d.name,
        size: d.size,
        from: d.from,
        created: d.createdAt.getTime(),
      })),
    });
  }
  if (url.pathname.startsWith("/api/inbox/")) {
    const device = await getCurrentDevice(req, user);
    if (!device)
      return sendJson(res, 400, {
        error: "This browser is not registered. Refresh the page.",
      });
    const tail = url.pathname.slice("/api/inbox/".length);
    const ack = req.method === "POST" && tail.endsWith("/ack");
    const id = decodeURIComponent(ack ? tail.slice(0, -4) : tail);
    const item = await transfers.findOne({
      _id: id,
      userId: user._id,
      to: device._id,
      status: "queued",
    });
    if (!item)
      return sendJson(res, 404, {
        error: "Delivery not found for this device.",
      });
    const decline = req.method === "POST" && tail.endsWith("/decline");
    if (decline) {
      await deleteStoredFile(item).catch(() => {});
      await transfers.deleteOne({ _id: id, userId: user._id, to: device._id, status: "queued" });
      return sendJson(res, 200, { declined: true });
    }
    if (ack) {
      const now = new Date();
      await transfers.updateOne(
        { _id: id, userId: user._id, status: "queued" },
        {
          $set: {
            status: "history",
            to: "",
            expiresAt: new Date(now.getTime() + HISTORY_MS),
            createdAt: now,
          },
        },
      );
      return sendJson(res, 200, { received: true });
    }
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": item.size,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`,
      "Cache-Control": "no-store",
    });
    fileBucket.openDownloadStream(new ObjectId(item.fileId)).on("error", () => res.destroy()).pipe(res);
    return;
  }
  if (req.method === "GET" && url.pathname.startsWith("/api/files/")) {
    const id = decodeURIComponent(url.pathname.slice("/api/files/".length));
    const item = await transfers.findOne({
      _id: id,
      userId: user._id,
      status: "history",
      kind: "file",
    });
    if (!item || item.expiresAt <= new Date())
      return sendJson(res, 404, {
        error: "File not found or history expired.",
      });
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": item.size,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`,
      "Cache-Control": "no-store",
    });
    fileBucket.openDownloadStream(new ObjectId(item.fileId)).on("error", () => res.destroy()).pipe(res);
    return;
  }
  return sendJson(res, 404, { error: "Not found." });
}

async function main() {
  await client.connect();
  const db = client.db(DB_NAME);
  users = db.collection("users");
  sessions = db.collection("sessions");
  devices = db.collection("devices");
  transfers = db.collection("transfers");
  fileBucket = new GridFSBucket(db, { bucketName: "files" });
  await Promise.all([
    users.createIndex({ email: 1 }, { unique: true }),
    users.createIndex({ googleSub: 1 }, { unique: true, sparse: true }),
    sessions.createIndex({ tokenHash: 1 }, { unique: true }),
    sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    devices.createIndex({ userId: 1 }),
    transfers.createIndex({ userId: 1, status: 1, createdAt: -1 }),
    transfers.createIndex({ userId: 1, to: 1, status: 1 }),
  ]);
  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error(error);
      if (!res.headersSent)
        sendJson(res, error.status || 500, {
          error: error.status
            ? error.message
            : "Server error. Check the server log.",
        });
      else res.destroy();
    });
  });
  server.listen(PORT, "0.0.0.0", () => {
    console.log("\n  LocalDrop is ready");
    console.log(`  Sign in here: http://localhost:${PORT}/login`);
    if (PUBLIC_URL) console.log(`  Public relay: ${PUBLIC_URL}/login`);
    else
      for (const entry of localInterfaces())
        console.log(
          `  On your phone (${entry.name}): http://${entry.address}:${PORT}/login`,
        );
    console.log(
      "  User accounts, devices and transfer records are stored in MongoDB.\n",
    );
  });
  const cleanup = async () => {
    try {
      while (true) {
        const expired = await transfers
          .find({ expiresAt: { $lte: new Date() } })
          .limit(250)
          .toArray();
        if (!expired.length) break;
        for (const item of expired) await deleteStoredFile(item).catch(() => {});
        await transfers.deleteMany({ _id: { $in: expired.map((x) => x._id) } });
        if (expired.length < 250) break;
      }
    } catch (error) {
      console.error("Transfer cleanup failed:", error.message);
    }
  };
  await cleanup();
  setInterval(cleanup, 10 * 60_000).unref();
}
main().catch((error) => {
  console.error("Could not connect to MongoDB:", error.message);
  process.exit(1);
});
