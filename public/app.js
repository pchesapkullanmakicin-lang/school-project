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
const userEntryForm = document.getElementById("userEntryForm");
const adminEntryForm = document.getElementById("adminEntryForm");
const entryAdminError = document.getElementById("entryAdminError");
const currentUserName = document.getElementById("currentUserName");
const currentUserId = document.getElementById("currentUserId");
const changeRole = document.getElementById("changeRole");
const joinForm = document.getElementById("joinForm");
const colorInput = document.getElementById("color");
const statusBox = document.getElementById("status");
const userList = document.getElementById("userList");
const userCount = document.getElementById("userCount");
const demoLocation = document.getElementById("demoLocation");

function setStatus(message, tone = "neutral") {
  statusBox.textContent = message;
  statusBox.dataset.tone = tone;
}

function selectRole(role) {
  const isUser = role === "user";
  userRoleButton.classList.toggle("active", isUser);
  adminRoleButton.classList.toggle("active", !isUser);
  userEntryForm.classList.toggle("is-hidden", !isUser);
  adminEntryForm.classList.toggle("is-hidden", isUser);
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

async function postJson(url, payload) {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (response.ok && (response.headers.get("content-type") || "").includes("application/json")) {
      return response.json();
    }
  } catch {
  }

  return postStatic(url, payload);
}

async function getJson(url) {
  try {
    const response = await fetch(url);

    if (response.ok && (response.headers.get("content-type") || "").includes("application/json")) {
      return response.json();
    }
  } catch {
  }

  if (url === "/api/locations") {
    return window.StaticTracker.latestLocations();
  }

  throw new Error("Istek basarisiz");
}

function postStatic(url, payload) {
  if (url === "/api/join") {
    return window.StaticTracker.joinUser(payload);
  }

  if (url === "/api/location") {
    return window.StaticTracker.saveLocation(currentProfile?.userId, payload);
  }

  if (url === "/api/leave") {
    return window.StaticTracker.leaveUser(currentProfile?.userId);
  }

  throw new Error("Istek basarisiz");
}

function getProfilePayload() {
  return {
    userId: currentProfile.userId,
    displayName: currentProfile.displayName,
    color: colorInput.value || currentProfile.color
  };
}

async function joinCurrentUser() {
  const result = await postJson("/api/join", getProfilePayload());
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
  const users = await getJson("/api/locations");
  renderUsers(users);

  if (!hasJoined && users.length > 0) {
    setStatus("Diger kullanicilar haritada gorunuyor. Kendi konumun icin paylasimi ac.");
  }
}

function startPolling() {
  refreshLocations();

  if (!locationsTimer) {
    locationsTimer = setInterval(refreshLocations, 2000);
  }

  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(() => {
      if (hasJoined && lastKnownPosition) {
        postJson("/api/location", lastKnownPosition).then(refreshLocations).catch(() => {});
      }
    }, 15000);
  }
}

async function enterUser(profile) {
  currentProfile = profile;
  colorInput.value = profile.color;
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

userEntryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(userEntryForm);
  const userId = sanitizeUserId(formData.get("userId"));
  const displayName = String(formData.get("displayName") || "").trim().slice(0, 64);

  if (!userId || !displayName) {
    return;
  }

  await enterUser({
    userId,
    displayName,
    color: formData.get("color") || "#1f8a70"
  });
});

async function tryServerAdminLogin(formData) {
  try {
    const response = await fetch("/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(formData)
    });

    if (response.ok && new URL(response.url).pathname === "/admin") {
      window.location.href = "/admin";
      return true;
    }
  } catch {
  }

  return false;
}

adminEntryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(adminEntryForm);
  entryAdminError.classList.remove("show");

  if (await tryServerAdminLogin(formData)) {
    return;
  }

  if (window.StaticTracker.loginAdmin(formData.get("username"), formData.get("password"))) {
    window.location.href = "/admin.html";
    return;
  }

  entryAdminError.classList.add("show");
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
      await postJson("/api/location", { latitude, longitude, accuracy });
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
  await postJson("/api/location", { latitude, longitude, accuracy: 25 });

  lastKnownPosition = { latitude, longitude, accuracy: 25 };
  map.setView([latitude, longitude], 13);
  setStatus("Test konumu gonderildi. Admin panelinde de gorunur.", "good");
  refreshLocations();
});

changeRole.addEventListener("click", async () => {
  if (watchId) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }

  await postJson("/api/leave", {}).catch(() => {});
  currentProfile = null;
  hasJoined = false;
  lastKnownPosition = null;
  appShell.classList.add("is-hidden");
  entryScreen.classList.remove("is-hidden");
  selectRole("user");
});

window.addEventListener("beforeunload", () => {
  if (currentProfile) {
    navigator.sendBeacon("/api/leave", new Blob(["{}"], { type: "application/json" }));
  }
});
