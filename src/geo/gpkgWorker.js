const src = new URL(self.location.href).searchParams.get("src");
if (!src) {
  throw new Error("GPKG worker src is missing.");
}

const debug = new URL(self.location.href).searchParams.get("debug") === "1";
const channel = debug ? new BroadcastChannel("austria-gpkg-debug") : null;
const MAX_RANGE_BYTES = 5 * 1024 * 1024;
const stats = {
  head: 0,
  get: 0,
  status206: 0,
  status200: 0,
  other: 0,
  bytes: 0,
  maxBody: 0,
  fullBody: 0,
};
let getLogged = 0;

function post(line) {
  if (channel) channel.postMessage(line);
}

function header(xhr, name) {
  const value = xhr.getResponseHeader(name);
  return value == null || value === "" ? "none" : value;
}

function fileLabel(url) {
  try {
    return new URL(url, self.location.href).pathname.split("/").pop();
  } catch {
    return String(url);
  }
}

function mb(bytes) {
  return `${(Number(bytes) / 1048576).toFixed(2)} MB`;
}

function summary(file) {
  return `gpkg summary ${file} head ${stats.head} get ${stats.get} 206 ${stats.status206} 200 ${stats.status200} other ${stats.other} bytes ${mb(stats.bytes)} maxBody ${mb(stats.maxBody)} fullBody ${stats.fullBody}`;
}

function parseRange(range) {
  const match = /^bytes=(\d+)-(\d+)$/.exec(range);
  if (!match) return null;
  const from = Number(match[1]);
  const to = Number(match[2]);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  return { from, to, length: to - from + 1 };
}

function fail(file, message) {
  post(summary(file));
  throw new Error(message);
}

const origOpen = XMLHttpRequest.prototype.open;
const origSend = XMLHttpRequest.prototype.send;
const origSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;

XMLHttpRequest.prototype.open = function (method, url, async, user, password) {
  this.__gpkgMethod = method;
  this.__gpkgUrl = url;
  this.__gpkgRange = "";
  return origOpen.call(this, method, url, async, user, password);
};

XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
  if (String(name).toLowerCase() === "range") this.__gpkgRange = String(value);
  return origSetRequestHeader.call(this, name, value);
};

XMLHttpRequest.prototype.send = function (...args) {
  const method = this.__gpkgMethod;
  const file = fileLabel(this.__gpkgUrl);
  if (method === "GET") {
    const range = parseRange(this.__gpkgRange);
    if (!range) {
      fail(file, `GPKG GET missing Range ${this.__gpkgRange || "none"}.`);
    }
    if (range.length > MAX_RANGE_BYTES) {
      fail(
        file,
        `GPKG GET Range ${this.__gpkgRange} is ${range.length} bytes.`,
      );
    }
  }

  const result = origSend.apply(this, args);

  if (method === "HEAD") {
    stats.head++;
    const length = header(this, "content-length");
    const acceptRanges = header(this, "accept-ranges");
    const encoding = header(this, "content-encoding");
    const lengthLabel = length === "none" ? "none" : mb(length);
    post(
      `gpkg HEAD ${file} status ${this.status} length ${lengthLabel} accept-ranges ${acceptRanges} encoding ${encoding}`,
    );
    if (this.status < 200 || this.status >= 300) {
      fail(file, `GPKG HEAD status ${this.status}.`);
    }
    if (length === "none" || !Number.isFinite(Number(length)) || Number(length) <= 0) {
      fail(file, "GPKG HEAD has no Content-Length.");
    }
    if (acceptRanges !== "bytes") {
      fail(file, `GPKG HEAD Accept-Ranges ${acceptRanges}.`);
    }
    if (encoding !== "none" && encoding !== "identity") {
      fail(file, `GPKG HEAD Content-Encoding ${encoding}.`);
    }
  }

  if (method === "GET") {
    const range = parseRange(this.__gpkgRange);
    const body = this.response && this.response.byteLength ? this.response.byteLength : 0;
    stats.get++;
    stats.bytes += body;
    if (body > stats.maxBody) stats.maxBody = body;
    if (this.status === 206) stats.status206++;
    else if (this.status === 200) stats.status200++;
    else stats.other++;
    if (this.status === 200) stats.fullBody++;
    const interesting =
      getLogged < 5 ||
      this.status !== 206 ||
      body >= 1024 * 1024 ||
      !body;
    if (interesting) {
      getLogged++;
      post(
        `gpkg GET ${file} status ${this.status} range ${this.__gpkgRange || "none"} body ${mb(body)} content-range ${header(this, "content-range")}${this.status === 200 ? " FULL BODY" : ""}`,
      );
      post(summary(file));
    }
    if (this.status !== 206) {
      fail(
        file,
        `GPKG GET status ${this.status} range ${this.__gpkgRange || "none"} body ${body}.`,
      );
    }
    if (!body) {
      fail(
        file,
        `GPKG GET empty status ${this.status} range ${this.__gpkgRange || "none"}.`,
      );
    }
    if (body !== range.length) {
      fail(
        file,
        `GPKG GET body ${body} != Range ${range.length}.`,
      );
    }
    const contentRange = header(this, "content-range");
    const expected = `bytes ${range.from}-${range.to}/`;
    if (!contentRange.startsWith(expected)) {
      fail(file, `GPKG GET Content-Range ${contentRange}.`);
    }
  }
  return result;
};

self.addEventListener("error", (event) => {
  post(`gpkg worker error ${event.message}`);
});

post("gpkg worker start");
importScripts(src);
