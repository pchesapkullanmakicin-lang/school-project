const API_BASE_URL = (window.API_BASE_URL || "https://school-project-dahu.onrender.com").replace(/\/$/, "");
const ADMIN_TOKEN_KEY = "liveLocationAdminToken";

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
const supportRequests = document.getElementById("supportRequests");
const supportCount = document.getElementById("supportCount");

function apiUrl(path) {
  return `${API_BASE_URL}${path}`;
}

function adminToken() {
  return sessionStorage.getItem(ADMIN_TOKEN_KEY);
}

async function requestAdmin(path, options = {}) {
  const token = adminToken();
  if (!token) {
    window.location.href = "/";
    return null;
  }

  const response = await fetch(apiUrl(path), {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await response.json() : null;

  if (!response.ok || data?.ok === false) {
    if (response.status === 401 || response.status === 403) {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      window.location.href = "/";
      return null;
    }

    throw new Error(data?.error || "Istek basarisiz");
  }

  return data;
}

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
        <button class="mini-button" data-action="${user.isActive ? "deactivate" : "activate"}" data-user-id="${user.id}" type="button">
          ${user.isActive ? "Pasife al" : "Aktife al"}
        </button>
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

function renderSupportRequests(requests = []) {
  supportCount.textContent = requests.filter((request) => request.status !== "resolved").length;
  supportRequests.innerHTML = "";

  if (requests.length === 0) {
    const empty = document.createElement("li");
    empty.innerHTML = "<p>Destek talebi yok.</p>";
    supportRequests.appendChild(empty);
    return;
  }

  requests.forEach((request) => {
    const item = document.createElement("li");
    item.innerHTML = `
      <small>ID: ${escapeHtml(request.userId)} - ${formatDate(request.createdAt)}</small>
      <p>${escapeHtml(request.message)}</p>
      <div class="actions-cell">
        <span class="pill ${request.status === "resolved" ? "offline" : "online"}">${request.status === "resolved" ? "Cozuldu" : "Acik"}</span>
        ${request.status === "resolved" ? "" : `<button class="mini-button" data-support-id="${request.id}" type="button">Cozuldu</button>`}
      </div>
    `;
    supportRequests.appendChild(item);
  });
}

function applyDashboard(dashboard) {
  activeUsers.textContent = dashboard.stats.activeUsers;
  totalUsers.textContent = dashboard.stats.totalUsers;
  totalLocations.textContent = dashboard.stats.totalLocations;
  renderAdminUsers(dashboard.users || []);
  renderSupportRequests(dashboard.supportRequests || []);
}

async function refreshDashboard() {
  const dashboard = await requestAdmin("/admin/api/dashboard");
  if (dashboard) {
    applyDashboard(dashboard);
  }
}

adminUsers.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;

  const userId = button.dataset.userId;
  const action = button.dataset.action;
  if (action === "delete" && !confirm("Bu kullanici ve konum kayitlari silinsin mi?")) {
    return;
  }

  const endpoints = {
    activate: "/admin/api/users/activate",
    deactivate: "/admin/api/users/deactivate",
    delete: "/admin/api/users/delete"
  };
  const endpoint = endpoints[action];
  if (!endpoint) return;

  const dashboard = await requestAdmin(endpoint, { method: "POST", body: { userId } });
  if (dashboard) {
    applyDashboard(dashboard);
  }
});

supportRequests.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-support-id]");
  if (!button) return;

  const dashboard = await requestAdmin("/admin/api/support/resolve", {
    method: "POST",
    body: { requestId: button.dataset.supportId }
  });

  if (dashboard) {
    applyDashboard(dashboard);
  }
});

clearLocations.addEventListener("click", async () => {
  if (!confirm("Tum konum gecmisi temizlensin mi?")) {
    return;
  }

  const dashboard = await requestAdmin("/admin/api/locations/clear", { method: "POST" });
  if (dashboard) {
    applyDashboard(dashboard);
  }
});

adminLogoutForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  window.location.href = "/";
});

refreshDashboard();
setInterval(() => refreshDashboard().catch(() => {}), 2000);
