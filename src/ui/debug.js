const logEl = document.getElementById("debug-log");
const linesEl = document.getElementById("debug-lines");

export function isDebugMode() {
  return location.hash === "#debug";
}

function stamp() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const ms = String(now.getMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function debugLog(message) {
  if (!isDebugMode()) return;
  const line = document.createElement("div");
  line.className = "debug-line";
  line.textContent = `${stamp()}  ${message}`;
  linesEl.appendChild(line);
  logEl.scrollTop = logEl.scrollHeight;
}

export function debugTimed(label) {
  const t0 = performance.now();
  debugLog(`${label}…`);
  return (extra = "") => {
    const ms = (performance.now() - t0).toFixed(0);
    debugLog(`${label}  ${ms} ms${extra ? `  ${extra}` : ""}`);
  };
}

export function applyDebugLayout(viewer) {
  const on = isDebugMode();
  document.getElementById("app").classList.toggle("debug", on);
  logEl.hidden = !on;
  if (on && !linesEl.childElementCount) {
    debugLog("Debug mode on");
  }
  viewer.resize();
}

export function watchDebugHash(viewer) {
  applyDebugLayout(viewer);
  window.addEventListener("hashchange", () => applyDebugLayout(viewer));
  window.addEventListener("resize", () => applyDebugLayout(viewer));
}
