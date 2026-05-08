const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {
  seedAdmin,
  upsertUser,
  markUserInactive,
  deleteUser,
  clearLocations,
  saveLocation,
  getLatestLocations,
  getStats,
  findAdmin,
  verifyPassword
} = require("./database");

const port = process.env.PORT || 3000;
const publicDir = path.join(__dirname, "..", "public");
const sessions = new Map();

seedAdmin();

function parseCookies(req) {
  return Object.fromEntries(
    (req.headers.cookie || "")
      .split(";")
      .map((cookie) => cookie.trim())
      .filter(Boolean)
      .map((cookie) => {
        const index = cookie.indexOf("=");
        return [decodeURIComponent(cookie.slice(0, index)), decodeURIComponent(cookie.slice(index + 1))];
      })
  );
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

function sendJson(res, data, status = 200) {
  send(res, status, JSON.stringify(data), {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
}

function redirect(res, location) {
  send(res, 302, "", { Location: location });
}

function getBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        req.destroy();
      }
    });
    req.on("end", () => resolve(body));
  });
}

async function parseBody(req) {
  const raw = await getBody(req);

  if ((req.headers["content-type"] || "").includes("application/json")) {
    return raw ? JSON.parse(raw) : {};
  }

  return Object.fromEntries(new URLSearchParams(raw));
}

function getUserId(req, res) {
  const cookies = parseCookies(req);

  if (cookies.visitorId) {
    return cookies.visitorId;
  }

  const visitorId = crypto.randomUUID();
  res.setHeader("Set-Cookie", `visitorId=${encodeURIComponent(visitorId)}; Path=/; SameSite=Lax; Max-Age=31536000`);
  return visitorId;
}

function setUserIdCookie(res, userId) {
  res.setHeader("Set-Cookie", `visitorId=${encodeURIComponent(userId)}; Path=/; SameSite=Lax; Max-Age=31536000`);
}

function getAdminSession(req) {
  const cookies = parseCookies(req);
  return cookies.adminSession ? sessions.get(cookies.adminSession) : null;
}

function requireAdmin(req, res) {
  if (getAdminSession(req)) {
    return true;
  }

  redirect(res, "/admin/login");
  return false;
}

function serveFile(res, fileName) {
  const filePath = path.resolve(publicDir, fileName);
  const ext = path.extname(filePath);
  const typeByExt = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8"
  };

  if (!filePath.startsWith(publicDir + path.sep) && filePath !== publicDir) {
    send(res, 403, "Erisim reddedildi", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  if (!fs.existsSync(filePath)) {
    send(res, 404, "Bulunamadi", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  send(res, 200, fs.readFileSync(filePath), { "Content-Type": typeByExt[ext] || "application/octet-stream" });
}

function publicUserPayload(row) {
  return {
    id: row.id,
    displayName: row.displayName,
    color: row.color,
    isActive: Boolean(row.isActive),
    latitude: row.latitude,
    longitude: row.longitude,
    accuracy: row.accuracy,
    lastSeenAt: row.lastSeenAt,
    locationAt: row.locationAt
  };
}

function sanitizeDisplayName(value) {
  return String(value || "Misafir")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 64) || "Misafir";
}

function sanitizeUserId(value) {
  return String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9_.-]/g, "")
    .slice(0, 40);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === "GET" && url.pathname === "/") {
      serveFile(res, "index.html");
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/locations") {
      sendJson(res, getLatestLocations().map(publicUserPayload));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/join") {
      const body = await parseBody(req);
      const requestedUserId = sanitizeUserId(body.userId);
      if (!requestedUserId) {
        sendJson(res, { ok: false, error: "Kullanici ID gerekli" }, 400);
        return;
      }

      const userId = requestedUserId;
      const displayName = sanitizeDisplayName(body.displayName);
      const color = /^#[0-9a-f]{6}$/i.test(body.color || "") ? body.color : "#1f8a70";

      setUserIdCookie(res, userId);
      upsertUser({ id: userId, displayName, color });
      sendJson(res, { ok: true, userId });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/location") {
      const body = await parseBody(req);
      const userId = getUserId(req, res);
      const latitude = Number(body.latitude);
      const longitude = Number(body.longitude);
      const accuracy = body.accuracy == null ? null : Number(body.accuracy);

      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        sendJson(res, { ok: false, error: "Gecersiz konum" }, 400);
        return;
      }

      if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        sendJson(res, { ok: false, error: "Gecersiz koordinat" }, 400);
        return;
      }

      saveLocation({
        userId,
        latitude,
        longitude,
        accuracy: Number.isFinite(accuracy) ? accuracy : null
      });

      sendJson(res, { ok: true });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/leave") {
      markUserInactive(getUserId(req, res));
      sendJson(res, { ok: true });
      return;
    }

    if (req.method === "GET" && url.pathname === "/admin/login") {
      serveFile(res, "admin-login.html");
      return;
    }

    if (req.method === "POST" && url.pathname === "/admin/login") {
      const body = await parseBody(req);
      const admin = findAdmin(body.username || "");

      if (!admin || !verifyPassword(body.password || "", admin.passwordHash)) {
        redirect(res, "/admin/login?error=1");
        return;
      }

      const sessionId = crypto.randomUUID();
      sessions.set(sessionId, { adminId: admin.id, username: admin.username, createdAt: Date.now() });
      res.setHeader("Set-Cookie", `adminSession=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800`);
      redirect(res, "/admin");
      return;
    }

    if (req.method === "POST" && url.pathname === "/admin/logout") {
      const cookies = parseCookies(req);
      if (cookies.adminSession) {
        sessions.delete(cookies.adminSession);
      }
      res.setHeader("Set-Cookie", "adminSession=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
      redirect(res, "/admin/login");
      return;
    }

    if (req.method === "GET" && url.pathname === "/admin") {
      if (!requireAdmin(req, res)) return;
      serveFile(res, "admin.html");
      return;
    }

    if (req.method === "GET" && url.pathname === "/admin/api/dashboard") {
      if (!requireAdmin(req, res)) return;
      sendJson(res, {
        stats: getStats(),
        users: getLatestLocations({ includeInactive: true }).map(publicUserPayload)
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/admin/api/users/deactivate") {
      if (!requireAdmin(req, res)) return;
      const body = await parseBody(req);
      markUserInactive(String(body.userId || ""));
      sendJson(res, {
        ok: true,
        stats: getStats(),
        users: getLatestLocations({ includeInactive: true }).map(publicUserPayload)
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/admin/api/users/delete") {
      if (!requireAdmin(req, res)) return;
      const body = await parseBody(req);
      deleteUser(String(body.userId || ""));
      sendJson(res, {
        ok: true,
        stats: getStats(),
        users: getLatestLocations({ includeInactive: true }).map(publicUserPayload)
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/admin/api/locations/clear") {
      if (!requireAdmin(req, res)) return;
      clearLocations();
      sendJson(res, {
        ok: true,
        stats: getStats(),
        users: getLatestLocations({ includeInactive: true }).map(publicUserPayload)
      });
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/")) {
      serveFile(res, url.pathname.slice(1));
      return;
    }

    send(res, 404, "Bulunamadi", { "Content-Type": "text/plain; charset=utf-8" });
  } catch (error) {
    console.error(error);
    sendJson(res, { ok: false, error: "Sunucu hatasi" }, 500);
  }
});

server.listen(port, () => {
  console.log(`Canli konum takip sistemi http://localhost:${port} adresinde calisiyor`);
});
