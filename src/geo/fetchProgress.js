export async function withFetchProgress(onPercent, work) {
  const orig = window.fetch;
  let received = 0;
  let expected = 0;
  let lastPct = 0;

  function report() {
    if (expected <= 0) return;
    const pct = Math.max(1, Math.min(99, Math.round((100 * received) / expected)));
    if (pct === lastPct) return;
    lastPct = pct;
    onPercent(pct);
  }

  window.fetch = async (input, init) => {
    const res = await orig(input, init);
    const total = Number(res.headers.get("content-length"));
    if (!Number.isFinite(total) || total <= 0) {
      throw new Error("TIFF response has no Content-Length.");
    }
    if (!res.body) {
      throw new Error("TIFF response has no body.");
    }
    expected += total;
    report();
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.byteLength;
      received += value.byteLength;
      report();
    }
    if (got !== total) {
      throw new Error(`TIFF response length ${got} != Content-Length ${total}.`);
    }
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
    const result = await work();
    onPercent(100);
    return result;
  } finally {
    window.fetch = orig;
  }
}
