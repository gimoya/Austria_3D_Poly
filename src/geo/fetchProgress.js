import { debugAddLoadBytes } from "../ui/debug.js";

export async function withFetchProgress(work) {
  const orig = window.fetch;

  window.fetch = async (input, init) => {
    const res = await orig(input, init);
    const total = Number(res.headers.get("content-length"));
    if (!Number.isFinite(total) || total <= 0) {
      throw new Error("TIFF response has no Content-Length.");
    }
    if (!res.body) {
      throw new Error("TIFF response has no body.");
    }
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.byteLength;
    }
    if (got !== total) {
      throw new Error(`TIFF response length ${got} != Content-Length ${total}.`);
    }
    debugAddLoadBytes(got);
    const body = new Uint8Array(got);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new Response(body, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  };

  try {
    return await work();
  } finally {
    window.fetch = orig;
  }
}
