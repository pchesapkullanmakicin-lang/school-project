const API_BASE_URL = (window.API_BASE_URL || "https://school-project-dahu.onrender.com").replace(/\/$/, "");
const ADMIN_TOKEN_KEY = "liveLocationAdminToken";

const map = L.map("map", { zoomControl: false }).setView([39.0, 35.0], 6);
const markers = new Map();
let watchId = null;
let hasJoined = false;
let lastKnownPosition = null;
let currentProfile = null;
let locationsTimer = null;
let heartbeatTimer = null;

L.control.zoom({ position: "bottomright" }).addTo(map);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap"
}).addTo(map);

const entryScreen = document.getElementById("entryScreen");
const appShell = document.getElementById("appShell");
const userRoleButton = document.getElementById("userRoleButton");
const adminRoleButton = document.getElementById("adminRoleButton");
const userAuthPanel = document.getElementById("userAuthPanel");
const loginModeButton = document.getElementById("loginModeButton");
const registerModeButton = document.getElementById("registerModeButton");
const userLoginForm = document.getElementById("userLoginForm");
const userRegisterForm = document.getElementById("userRegisterForm");
const userLoginError = document.getElementById("userLoginError");
const userRegisterError = document.getElementById("userRegisterError");
const adminEntryForm = document.getElementById("adminEntryForm");
const entryAdminError = document.getElementById("entryAdminError");
const currentUserName = document.getElementById("currentUserName");
const currentUserId = document.getElementById("currentUserId");
const changeRole = document.getElementById("changeRole");
const joinForm = document.getElementById("joinForm");
const supportForm = document.getElementById("supportForm");
const colorInput = document.getElementById("color");
const statusBox = document.getElementById("status");
const userList = document.getElementById("userList");
const userCount = document.getElementById("userCount");
const demoLocation = document.getElementById("demoLocation");

function apiUrl(path) {
  return `${API_BASE_URL}${path}`;
}

async function requestJson(path, options = {}) {
  const response = await fetch(apiUrl(path), {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await response.json() : null;

  if (!response.ok || data?.ok === false) {
    throw new Error(data?.error || "Istek basarisiz");
  }

  return data;
}

function setStatus(message, tone = "neutral") {
  statusBox.textContent = message;
  statusBox.dataset.tone = tone;
}

function selectRole(role) {
  const isUser = role === "user";
  userRoleButton.classList.toggle("active", isUser);
  adminRoleButton.classList.toggle("active", !isUser);
  userAuthPanel.classList.toggle("is-hidden", !isUser);
  adminEntryForm.classList.toggle("is-hidden", isUser);
}

function selectUserMode(mode) {
  const isLogin = mode === "login";
  loginModeButton.classList.toggle("active", isLogin);
  registerModeButton.classList.toggle("active", !isLogin);
  userLoginForm.classList.toggle("is-hidden", !isLogin);
  userRegisterForm.classList.toggle("is-hidden", isLogin);
  userLoginError.classList.remove("show");
  userRegisterError.classList.remove("show");
}

function sanitizeUserId(value) {
  return String(value || "").trim().replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 40);
}

function markerIcon(color) {
  return L.divIcon({
    className: "live-marker",
    html: `<span style="background:${color}"></span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14]
  });
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function getProfilePayload() {
  return {
    userId: currentProfile.userId,
    displayName: currentProfile.displayName,
    color: colorInput.value || currentProfile.color
  };
}

async function joinCurrentUser() {
  const result = await requestJson("/api/join", {
    method: "POST",
    body: getProfilePayload()
  });
  currentProfile.userId = result.userId || currentProfile.userId;
  hasJoined = true;
}

function renderUsers(users) {
  userCount.textContent = users.length;
  userList.innerHTML = "";

  users.forEach((user) => {
    if (Number.isFinite(user.latitude) && Number.isFinite(user.longitude)) {
      const latLng = [user.latitude, user.longitude];
      const popup = `${escapeHtml(user.displayName)}<br>${new Date(user.lastSeenAt).toLocaleTimeString("tr-TR")}`;

      if (markers.has(user.id)) {
        markers.get(user.id).setLatLng(latLng).setPopupContent(popup).setIcon(markerIcon(user.color));
      } else {
        markers.set(user.id, L.marker(latLng, { icon: markerIcon(user.color) }).addTo(map).bindPopup(popup));
      }
    }

    const item = document.createElement("li");
    item.innerHTML = `
      <span class="user-dot" style="background:${user.color}"></span>
      <div>
        <strong>${escapeHtml(user.displayName)}</strong>
        <small>ID: ${escapeHtml(user.id)}${user.locationAt ? ` - ${new Date(user.locationAt).toLocaleTimeString("tr-TR")}` : " - Konum bekleniyor"}</small>
      </div>
    `;
    userList.appendChild(item);
  });

  for (const [id, marker] of markers) {
    if (!users.some((user) => user.id === id)) {
      marker.remove();
      markers.delete(id);
    }
  }
}

async function refreshLocations() {
  const users = await requestJson("/api/locations");
  renderUsers(users);

  if (!hasJoined && users.length > 0) {
    setStatus("Diger kullanicilar haritada gorunuyor. Kendi konumun icin paylasimi ac.");
  }
}

function startPolling() {
  refreshLocations().catch(() => setStatus("Backend baglantisi kurulamadı. Render servisinin acik oldugunu kontrol et.", "bad"));

  if (!locationsTimer) {
    locationsTimer = setInterval(() => refreshLocations().catch(() => {}), 2000);
  }

  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(() => {
      if (hasJoined && lastKnownPosition) {
        requestJson("/api/location", {
          method: "POST",
          body: { userId: currentProfile.userId, ...lastKnownPosition }
        }).then(refreshLocations).catch(() => {});
      }
    }, 15000);
  }
}

async function enterUser(profile) {
  currentProfile = profile;
  colorInput.value = profile.color || "#1f8a70";
  currentUserName.textContent = profile.displayName;
  currentUserId.textContent = `ID: ${profile.userId}`;

  await joinCurrentUser();

  entryScreen.classList.add("is-hidden");
  appShell.classList.remove("is-hidden");
  setStatus("Giris yapildi. Konumunu paylasmak icin butona bas.", "good");

  setTimeout(() => {
    map.invalidateSize();
    startPolling();
  }, 50);
}

userRoleButton.addEventListener("click", () => selectRole("user"));
adminRoleButton.addEventListener("click", () => selectRole("admin"));
loginModeButton.addEventListener("click", () => selectUserMode("login"));
registerModeButton.addEventListener("click", () => selectUserMode("register"));

userLoginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(userLoginForm);
  const userId = sanitizeUserId(formData.get("userId"));
  const password = String(formData.get("password") || "");

  if (!userId || !password) {
    return;
  }

  userLoginError.classList.remove("show");

  try {
    const profile = await requestJson("/api/login", { method: "POST", body: { userId, password } });
    await enterUser(profile);
  } catch {
    userLoginError.classList.add("show");
  }
});

userRegisterForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(userRegisterForm);
  const userId = sanitizeUserId(formData.get("userId"));
  const displayName = String(formData.get("displayName") || "").trim().slice(0, 64);
  const password = String(formData.get("password") || "");

  if (!userId || !displayName || password.length < 4) {
    userRegisterError.classList.add("show");
    return;
  }

  userRegisterError.classList.remove("show");

  try {
    const profile = await requestJson("/api/register", {
      method: "POST",
      body: {
        userId,
        displayName,
        password,
        color: formData.get("color") || "#1f8a70"
      }
    });
    await enterUser(profile);
  } catch {
    userRegisterError.classList.add("show");
  }
});

adminEntryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(adminEntryForm);
  entryAdminError.classList.remove("show");

  try {
    const result = await requestJson("/admin/api/login", {
      method: "POST",
      body: {
        username: formData.get("username"),
        password: formData.get("password")
      }
    });
    sessionStorage.setItem(ADMIN_TOKEN_KEY, result.token);
    window.location.href = "/admin.html";
  } catch {
    entryAdminError.classList.add("show");
  }
});

joinForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!currentProfile) {
    entryScreen.classList.remove("is-hidden");
    appShell.classList.add("is-hidden");
    return;
  }

  await joinCurrentUser();
  setStatus("Konum izni bekleniyor...", "neutral");

  if (!navigator.geolocation) {
    setStatus("Tarayicin konum ozelligini desteklemiyor.", "bad");
    return;
  }

  if (watchId) {
    navigator.geolocation.clearWatch(watchId);
  }

  watchId = navigator.geolocation.watchPosition(
    async (position) => {
      const { latitude, longitude, accuracy } = position.coords;
      lastKnownPosition = { latitude, longitude, accuracy };
      await requestJson("/api/location", {
        method: "POST",
        body: { userId: currentProfile.userId, latitude, longitude, accuracy }
      });
      map.setView([latitude, longitude], Math.max(map.getZoom(), 14));
      setStatus("Konumun canli olarak paylasiliyor.", "good");
      refreshLocations();
    },
    () => {
      setStatus("Konum izni verilmedi. Haritada diger kullanicilari gorebilirsin.", "bad");
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
  );
});

demoLocation.addEventListener("click", async () => {
  if (!currentProfile) {
    return;
  }

  const baseLatitude = 41.0082;
  const baseLongitude = 28.9784;
  const latitude = baseLatitude + (Math.random() - 0.5) * 0.08;
  const longitude = baseLongitude + (Math.random() - 0.5) * 0.08;

  await joinCurrentUser();
  await requestJson("/api/location", {
    method: "POST",
    body: { userId: currentProfile.userId, latitude, longitude, accuracy: 25 }
  });

  lastKnownPosition = { latitude, longitude, accuracy: 25 };
  map.setView([latitude, longitude], 13);
  setStatus("Test konumu gonderildi. Admin panelinde de gorunur.", "good");
  refreshLocations();
});

supportForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!currentProfile) {
    return;
  }

  const message = String(new FormData(supportForm).get("message") || "").trim();
  if (!message) {
    return;
  }

  try {
    await requestJson("/api/support", {
      method: "POST",
      body: {
        userId: currentProfile.userId,
        message
      }
    });
    supportForm.reset();
    setStatus("Destek talebin admine gonderildi.", "good");
  } catch {
    setStatus("Destek talebi gonderilemedi.", "bad");
  }
});

changeRole.addEventListener("click", async () => {
  if (watchId) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }

  await requestJson("/api/leave", { method: "POST", body: { userId: currentProfile?.userId } }).catch(() => {});
  currentProfile = null;
  hasJoined = false;
  lastKnownPosition = null;
  appShell.classList.add("is-hidden");
  entryScreen.classList.remove("is-hidden");
  selectRole("user");
  selectUserMode("login");
});

window.addEventListener("beforeunload", () => {
  if (currentProfile) {
    navigator.sendBeacon(
      apiUrl("/api/leave"),
      new Blob([JSON.stringify({ userId: currentProfile.userId })], { type: "application/json" })
    );
  }
});
