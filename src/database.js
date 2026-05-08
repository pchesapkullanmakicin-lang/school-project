const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const dataDir = path.join(__dirname, "..", "data");
const dbPath = path.join(dataDir, "tracker.json");

fs.mkdirSync(dataDir, { recursive: true });

const initialState = {
  admins: [],
  users: {},
  locations: []
};

function readState() {
  if (!fs.existsSync(dbPath)) {
    writeState(initialState);
    return structuredClone(initialState);
  }

  return JSON.parse(fs.readFileSync(dbPath, "utf8"));
}

function writeState(state) {
  fs.writeFileSync(dbPath, JSON.stringify(state, null, 2));
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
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
    isActive: true,
    createdAt: existing?.createdAt || now,
    lastSeenAt: now
  };

  writeState(state);
}

function markUserInactive(userId) {
  const state = readState();

  if (state.users[userId]) {
    state.users[userId].isActive = false;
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
  upsertUser,
  markUserInactive,
  deleteUser,
  clearLocations,
  saveLocation,
  getLatestLocations,
  getStats,
  findAdmin,
  verifyPassword
};
