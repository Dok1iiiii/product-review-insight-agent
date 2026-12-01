const ROLE_KEY = "review-insight-role";
let staticApiPromise = null;

export function getRole() {
  return localStorage.getItem(ROLE_KEY) === "operator" ? "operator" : "admin";
}

export function setRole(role) {
  localStorage.setItem(ROLE_KEY, role === "operator" ? "operator" : "admin");
}

async function request(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    "X-User-Role": getRole(),
    ...(options.headers || {})
  };
  const staticMode =
    location.hostname === "github.io" ||
    location.hostname.endsWith(".github.io") ||
    new URLSearchParams(location.search).has("static");
  if (staticMode) {
    staticApiPromise ||= import("./static-api.js");
    const module = await staticApiPromise;
    return module.staticRequest(path, { ...options, headers });
  }
  const response = await fetch(path, { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `请求失败 (${response.status})`);
  }
  return payload;
}

export const api = {
  config: () => request("/api/config"),
  tasks: () => request("/api/tasks"),
  task: (id) => request(`/api/tasks/${encodeURIComponent(id)}`),
  analyze: (payload) =>
    request("/api/analyze", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  recognizeImage: (payload) =>
    request("/api/images/recognize", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  rerun: (id) =>
    request(`/api/tasks/${encodeURIComponent(id)}/rerun`, {
      method: "POST",
      body: "{}"
    }),
  deleteTask: (id) =>
    request(`/api/tasks/${encodeURIComponent(id)}`, {
      method: "DELETE"
    }),
  saveConfig: (payload) =>
    request("/api/config", {
      method: "PUT",
      body: JSON.stringify(payload)
    })
};
