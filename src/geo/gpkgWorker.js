const src = new URL(self.location.href).searchParams.get("src");
if (!src) {
  throw new Error("GPKG worker src is missing.");
}

let received = 0;
const origOpen = XMLHttpRequest.prototype.open;
const origSend = XMLHttpRequest.prototype.send;

XMLHttpRequest.prototype.open = function (method, url, async, user, password) {
  this.__gpkgMethod = method;
  return origOpen.call(this, method, url, async, user, password);
};

XMLHttpRequest.prototype.send = function (...args) {
  const result = origSend.apply(this, args);
  if (this.__gpkgMethod === "GET") {
    if (!this.response || !this.response.byteLength) {
      throw new Error("GPKG range response is empty.");
    }
    received += this.response.byteLength;
    self.postMessage({ gpkgProgress: true, received });
  }
  return result;
};

importScripts(src);
