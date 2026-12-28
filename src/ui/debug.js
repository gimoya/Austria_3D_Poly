const logEl = document.getElementById("debug-log");
const linesEl = document.getElementById("debug-lines");
const copyBtn = document.getElementById("debug-copy");

export function isDebugMode() {
  return location.hash === "#debug";
}

function stamp() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function appendLine(className, text) {
  const line = document.createElement("div");
  line.className = className;
  line.textContent = text;
  linesEl.appendChild(line);
  linesEl.scrollTop = linesEl.scrollHeight;
}

export function debugLog(message) {
  if (!isDebugMode()) return;
  appendLine("debug-line", `${stamp()}  ${message}`);
}

export function debugDetail(message) {
  if (!isDebugMode()) return;
  appendLine("debug-detail", `    ${message}`);
}

export function debugBreak() {
  if (!isDebugMode()) return;
  if (!linesEl.childElementCount) return;
  const last = linesEl.lastElementChild;
  if (last.classList.contains("debug-break")) return;
  appendLine("debug-break", "");
}

export function debugClear() {
  linesEl.replaceChildren();
}

function debugText() {
  return [...linesEl.children].map((line) => line.textContent).join("\n");
}

export function debugMb(bytes) {
  return `${(Number(bytes) / 1048576).toFixed(2)} MB`;
}

let loadBytes = 0;

export function debugLoadSizeReset() {
  loadBytes = 0;
}

export function debugAddLoadBytes(bytes) {
  loadBytes += Number(bytes);
}

export function debugLoadSize() {
  return debugMb(loadBytes);
}

export function debugMemory(label) {
  if (!isDebugMode()) return;
  const parts = [label];
  if (navigator.deviceMemory) parts.push(`deviceMemory ${navigator.deviceMemory} GB`);
  if (performance.memory) {
    const mb = (n) => `${Math.round(n / 1048576)} MiB`;
    parts.push(`heap ${mb(performance.memory.usedJSHeapSize)}/${mb(performance.memory.jsHeapSizeLimit)}`);
  }
  debugDetail(parts.join(" "));
}

const gpkgChannel = new BroadcastChannel("austria-gpkg-debug");
gpkgChannel.addEventListener("message", (event) => {
  debugDetail(String(event.data));
});

export function debugTimed(label) {
  debugLog(label);
  const t0 = performance.now();
  return (extra = "") => {
    if (extra) {
      for (const line of String(extra).split("\n")) {
        if (line) debugDetail(line);
      }
    }
    const seconds = Math.ceil((performance.now() - t0) / 1000);
    debugDetail(`${seconds} s`);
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
  copyBtn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(debugText());
    copyBtn.textContent = "Copied";
    window.setTimeout(() => {
      copyBtn.textContent = "Copy";
    }, 1000);
  });
  window.addEventListener("hashchange", () => applyDebugLayout(viewer));
  window.addEventListener("resize", () => applyDebugLayout(viewer));
}
