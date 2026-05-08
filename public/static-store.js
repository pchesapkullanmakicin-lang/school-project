(function () {
  const STORAGE_KEY = "liveLocationTrackerStaticState";
  const ADMIN_KEY = "liveLocationTrackerAdmin";
  const ACTIVE_WINDOW_MS = 30_000;

  function emptyState() {
    return {
      users: {},
      locations: []
    };
  }

  function readState() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || emptyState();
    } catch {
      return emptyState();
    }
  }

  function writeState(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function cleanUserId(value) {
    return String(value || "").trim().replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 40);
  }

  function cleanName(value) {
    return String(value || "Misafir").replace(/[<>]/g, "").trim().slice(0, 64) || "Misafir";
  }

  function joinUser(profile) {
    const state = readState();
    const userId = cleanUserId(profile.userId);
    const now = new Date().toISOString();

    if (!userId) {
      throw new Error("Kullanici ID gerekli");
    }

    state.users[userId] = {
      id: userId,
      displayName: cleanName(profile.displayName),
      color: /^#[0-9a-f]{6}$/i.test(profile.color || "") ? profile.color : "#1f8a70",
      isActive: true,
      createdAt: state.users[userId]?.createdAt || now,
      lastSeenAt: now
    };

    writeState(state);
    return { ok: true, userId };
  }

  function saveLocation(userId, location) {
    const state = readState();
    const id = cleanUserId(userId);
    const latitude = Number(location.latitude);
    const longitude = Number(location.longitude);
    const accuracy = location.accuracy == null ? null : Number(location.accuracy);
    const now = new Date().toISOString();

    if (!id || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      throw new Error("Gecersiz konum");
    }

    if (!state.users[id]) {
      state.users[id] = {
        id,
        displayName: "Misafir",
        color: "#1f8a70",
        isActive: true,
        createdAt: now,
        lastSeenAt: now
      };
    }

    state.users[id].isActive = true;
    state.users[id].lastSeenAt = now;
    state.locations.push({
      id: `${id}-${Date.now()}`,
      userId: id,
      latitude,
      longitude,
      accuracy: Number.isFinite(accuracy) ? accuracy : null,
      createdAt: now
    });

    if (state.locations.length > 5000) {
      state.locations = state.locations.slice(-5000);
    }

    writeState(state);
    return { ok: true };
  }

  function leaveUser(userId) {
    const state = readState();
    const id = cleanUserId(userId);

    if (state.users[id]) {
      state.users[id].isActive = false;
      state.users[id].lastSeenAt = new Date().toISOString();
      writeState(state);
    }

    return { ok: true };
  }

  function latestLocations(includeInactive = false) {
    const state = readState();
    const latestByUser = new Map();
    const cutoff = Date.now() - ACTIVE_WINDOW_MS;

    state.locations.forEach((location) => {
      latestByUser.set(location.userId, location);
    });

    return Object.values(state.users)
      .map((user) => {
        const location = latestByUser.get(user.id);
        const isActive = Boolean(user.isActive) && new Date(user.lastSeenAt).getTime() >= cutoff;

        return {
          id: user.id,
          displayName: user.displayName,
          color: user.color,
          isActive,
          latitude: location?.latitude ?? null,
          longitude: location?.longitude ?? null,
          accuracy: location?.accuracy ?? null,
          lastSeenAt: user.lastSeenAt,
          locationAt: location?.createdAt ?? null
        };
      })
      .filter((user) => includeInactive || user.isActive)
      .sort((a, b) => new Date(b.lastSeenAt) - new Date(a.lastSeenAt));
  }

  function dashboard() {
    const state = readState();
    const users = latestLocations(true);

    return {
      stats: {
        activeUsers: users.filter((user) => user.isActive).length,
        totalUsers: Object.keys(state.users).length,
        totalLocations: state.locations.length
      },
      users
    };
  }

  function deactivateUser(userId) {
    return leaveUser(userId);
  }

  function deleteUser(userId) {
    const state = readState();
    const id = cleanUserId(userId);
    delete state.users[id];
    state.locations = state.locations.filter((location) => location.userId !== id);
    writeState(state);
    return { ok: true };
  }

  function clearLocations() {
    const state = readState();
    state.locations = [];
    writeState(state);
    return { ok: true };
  }

  function loginAdmin(username, password) {
    if (username === "admin" && password === "admin123") {
      sessionStorage.setItem(ADMIN_KEY, "true");
      return true;
    }

    return false;
  }

  function logoutAdmin() {
    sessionStorage.removeItem(ADMIN_KEY);
  }

  function isAdminLoggedIn() {
    return sessionStorage.getItem(ADMIN_KEY) === "true";
  }

  window.StaticTracker = {
    joinUser,
    saveLocation,
    leaveUser,
    latestLocations,
    dashboard,
    deactivateUser,
    deleteUser,
    clearLocations,
    loginAdmin,
    logoutAdmin,
    isAdminLoggedIn
  };
})();
