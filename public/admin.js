const adminMap = L.map("adminMap", { zoomControl: false }).setView([39.0, 35.0], 6);
const adminMarkers = new Map();

L.control.zoom({ position: "bottomright" }).addTo(adminMap);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap"
}).addTo(adminMap);

const activeUsers = document.getElementById("activeUsers");
const totalUsers = document.getElementById("totalUsers");
const totalLocations = document.getElementById("totalLocations");
const adminUsers = document.getElementById("adminUsers");
const clearLocations = document.getElementById("clearLocations");
const adminLogoutForm = document.getElementById("adminLogoutForm");

function markerIcon(color, isActive) {
  return L.divIcon({
    className: `live-marker ${isActive ? "" : "inactive"}`,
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

function formatDate(value) {
  return value ? new Date(value).toLocaleString("tr-TR") : "-";
}

function renderAdminUsers(users) {
  adminUsers.innerHTML = "";

  users.forEach((user) => {
    if (Number.isFinite(user.latitude) && Number.isFinite(user.longitude)) {
      const latLng = [user.latitude, user.longitude];
      const popup = `${escapeHtml(user.displayName)}<br>${formatDate(user.locationAt)}`;

      if (adminMarkers.has(user.id)) {
        adminMarkers.get(user.id).setLatLng(latLng).setPopupContent(popup).setIcon(markerIcon(user.color, user.isActive));
      } else {
        adminMarkers.set(user.id, L.marker(latLng, { icon: markerIcon(user.color, user.isActive) }).addTo(adminMap).bindPopup(popup));
      }
    }

    const row = document.createElement("tr");
    row.innerHTML = `
      <td>
        <span class="user-dot" style="background:${user.color}"></span>
        <span class="table-user">
          <strong>${escapeHtml(user.displayName)}</strong>
          <small>ID: ${escapeHtml(user.id)}</small>
        </span>
      </td>
      <td><span class="pill ${user.isActive ? "online" : "offline"}">${user.isActive ? "Aktif" : "Pasif"}</span></td>
      <td>${formatDate(user.lastSeenAt)}</td>
      <td>${Number.isFinite(user.latitude) ? `${user.latitude.toFixed(5)}, ${user.longitude.toFixed(5)}` : "-"}</td>
      <td class="actions-cell">
        <button class="mini-button" data-action="deactivate" data-user-id="${user.id}" type="button">Pasife al</button>
        <button class="mini-button danger" data-action="delete" data-user-id="${user.id}" type="button">Sil</button>
      </td>
    `;
    adminUsers.appendChild(row);
  });

  for (const [id, marker] of adminMarkers) {
    const stillVisible = users.some((user) => user.id === id && Number.isFinite(user.latitude) && Number.isFinite(user.longitude));
    if (!stillVisible) {
      marker.remove();
      adminMarkers.delete(id);
    }
  }
}

function applyDashboard(dashboard) {
  activeUsers.textContent = dashboard.stats.activeUsers;
  totalUsers.textContent = dashboard.stats.totalUsers;
  totalLocations.textContent = dashboard.stats.totalLocations;
  renderAdminUsers(dashboard.users);
}

async function postAdmin(url, payload = {}) {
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

  if (!window.StaticTracker.isAdminLoggedIn()) {
    window.location.href = "/";
    return null;
  }

  if (url === "/admin/api/users/deactivate") {
    window.StaticTracker.deactivateUser(payload.userId);
  }

  if (url === "/admin/api/users/delete") {
    window.StaticTracker.deleteUser(payload.userId);
  }

  if (url === "/admin/api/locations/clear") {
    window.StaticTracker.clearLocations();
  }

  return window.StaticTracker.dashboard();
}

async function refreshDashboard() {
  try {
    const response = await fetch("/admin/api/dashboard");

    if (response.ok && (response.headers.get("content-type") || "").includes("application/json")) {
      const dashboard = await response.json();
      applyDashboard(dashboard);
      return;
    }
  } catch {
  }

  if (!window.StaticTracker.isAdminLoggedIn()) {
    window.location.href = "/";
    return;
  }

  applyDashboard(window.StaticTracker.dashboard());
}

adminUsers.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;

  const userId = button.dataset.userId;
  const action = button.dataset.action;
  if (action === "delete" && !confirm("Bu kullanici ve konum kayitlari silinsin mi?")) {
    return;
  }

  const endpoint = action === "delete" ? "/admin/api/users/delete" : "/admin/api/users/deactivate";
  const dashboard = await postAdmin(endpoint, { userId });

  if (dashboard) {
    applyDashboard(dashboard);
  }
});

clearLocations.addEventListener("click", async () => {
  if (!confirm("Tum konum gecmisi temizlensin mi?")) {
    return;
  }

  const dashboard = await postAdmin("/admin/api/locations/clear");

  if (dashboard) {
    applyDashboard(dashboard);
  }
});

adminLogoutForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  window.StaticTracker.logoutAdmin();

  try {
    await fetch("/admin/logout", { method: "POST" });
  } catch {
  }

  window.location.href = "/";
});

refreshDashboard();
setInterval(refreshDashboard, 2000);
