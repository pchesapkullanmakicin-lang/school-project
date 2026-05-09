const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const dataDir = path.join(__dirname, "..", "data");
const dbPath = path.join(dataDir, "tracker.json");

fs.mkdirSync(dataDir, { recursive: true });

const initialState = {
  admins: [],
  users: {},
  locations: [],
  supportRequests: []
};

function readState() {
  if (!fs.existsSync(dbPath)) {
    writeState(initialState);
    return structuredClone(initialState);
  }

  const state = JSON.parse(fs.readFileSync(dbPath, "utf8"));
  state.admins ||= [];
  state.users ||= {};
  state.locations ||= [];
  state.supportRequests ||= [];
  return state;
}

function writeState(state) {
  fs.writeFileSync(dbPath, JSON.stringify(state, null, 2));
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash) {
    return false;
  }

  const [salt, hash] = storedHash.split(":");
  const candidate = hashPassword(password, salt).split(":")[1];
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(candidate, "hex"));
}

function seedAdmin() {
  const state = readState();
  const username = process.env.ADMIN_USERNAME || "admin";
  const password = process.env.ADMIN_PASSWORD || "admin123";

  if (!state.admins.some((admin) => admin.username === username)) {
    state.admins.push({
      id: crypto.randomUUID(),
      username,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString()
    });
    writeState(state);
  }
}

function upsertUser(user) {
  const state = readState();
  const now = new Date().toISOString();
  const existing = state.users[user.id];

  state.users[user.id] = {
    id: user.id,
    displayName: user.displayName,
    color: user.color,
    passwordHash: existing?.passwordHash,
    isActive: true,
    createdAt: existing?.createdAt || now,
    lastSeenAt: now
  };

  writeState(state);
}

function registerUser(user) {
  const state = readState();
  const now = new Date().toISOString();
  const existing = state.users[user.id];

  if (existing?.passwordHash) {
    return { ok: false, error: "Bu ID kullaniliyor" };
  }

  state.users[user.id] = {
    id: user.id,
    displayName: user.displayName,
    color: user.color,
    passwordHash: hashPassword(user.password),
    isActive: true,
    createdAt: existing?.createdAt || now,
    lastSeenAt: now
  };

  writeState(state);

  return {
    ok: true,
    userId: user.id,
    displayName: user.displayName,
    color: user.color
  };
}

function loginUser(userId, password) {
  const state = readState();
  const user = state.users[userId];

  if (!user || !verifyPassword(password, user.passwordHash)) {
    return { ok: false, error: "Giris basarisiz" };
  }

  user.isActive = true;
  user.lastSeenAt = new Date().toISOString();
  writeState(state);

  return {
    ok: true,
    userId: user.id,
    displayName: user.displayName,
    color: user.color
  };
}

function markUserInactive(userId) {
  const state = readState();

  if (state.users[userId]) {
    state.users[userId].isActive = false;
    state.users[userId].lastSeenAt = new Date().toISOString();
    writeState(state);
  }
}

function markUserActive(userId) {
  const state = readState();

  if (state.users[userId]) {
    state.users[userId].isActive = true;
    state.users[userId].lastSeenAt = new Date().toISOString();
    writeState(state);
  }
}

function deleteUser(userId) {
  const state = readState();
  delete state.users[userId];
  state.locations = state.locations.filter((location) => location.userId !== userId);
  writeState(state);
}

function clearLocations() {
  const state = readState();
  state.locations = [];
  writeState(state);
}

function createSupportRequest({ userId, message }) {
  const state = readState();
  const request = {
    id: crypto.randomUUID(),
    userId,
    message: String(message || "").trim().slice(0, 1000),
    status: "open",
    createdAt: new Date().toISOString(),
    resolvedAt: null
  };

  state.supportRequests.push(request);
  writeState(state);
  return request;
}

function resolveSupportRequest(requestId) {
  const state = readState();
  const request = state.supportRequests.find((item) => item.id === requestId);

  if (request) {
    request.status = "resolved";
    request.resolvedAt = new Date().toISOString();
    writeState(state);
  }
}

function getSupportRequests() {
  return readState().supportRequests
    .slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function saveLocation(location) {
  const state = readState();
  const now = new Date().toISOString();

  if (state.users[location.userId]) {
    state.users[location.userId].isActive = true;
    state.users[location.userId].lastSeenAt = now;
  }

  state.locations.push({
    id: crypto.randomUUID(),
    userId: location.userId,
    latitude: location.latitude,
    longitude: location.longitude,
    accuracy: location.accuracy,
    createdAt: now
  });

  if (state.locations.length > 5000) {
    state.locations = state.locations.slice(-5000);
  }

  writeState(state);
}

function getLatestLocations({ includeInactive = false } = {}) {
  const state = readState();
  const latestByUser = new Map();
  const activeCutoff = Date.now() - 30_000;

  state.locations.forEach((location) => {
    latestByUser.set(location.userId, location);
  });

  return Object.values(state.users)
    .map((user) => ({
      ...user,
      isActive: user.isActive && new Date(user.lastSeenAt).getTime() >= activeCutoff
    }))
    .filter((user) => includeInactive || user.isActive)
    .map((user) => {
      const location = latestByUser.get(user.id);

      return {
        id: user.id,
        displayName: user.displayName,
        color: user.color,
        isActive: user.isActive,
        createdAt: user.createdAt,
        lastSeenAt: user.lastSeenAt,
        latitude: location?.latitude ?? null,
        longitude: location?.longitude ?? null,
        accuracy: location?.accuracy ?? null,
        locationAt: location?.createdAt ?? null
      };
    })
    .sort((a, b) => new Date(b.lastSeenAt) - new Date(a.lastSeenAt));
}

function getStats() {
  const state = readState();
  const users = Object.values(state.users);
  const activeCutoff = Date.now() - 30_000;

  return {
    activeUsers: users.filter((user) => user.isActive && new Date(user.lastSeenAt).getTime() >= activeCutoff).length,
    totalUsers: users.length,
    totalLocations: state.locations.length
  };
}

function findAdmin(username) {
  return readState().admins.find((admin) => admin.username === username);
}

module.exports = {
  seedAdmin,
  registerUser,
  loginUser,
  upsertUser,
  markUserInactive,
  markUserActive,
  deleteUser,
  clearLocations,
  createSupportRequest,
  resolveSupportRequest,
  getSupportRequests,
  saveLocation,
  getLatestLocations,
  getStats,
  findAdmin,
  verifyPassword
};
