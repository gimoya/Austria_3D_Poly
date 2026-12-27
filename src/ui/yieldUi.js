const YIELD_MS = 40;
let lastYield = 0;

export function yieldToUi() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export async function yieldIfDue() {
  const now = performance.now();
  if (now - lastYield < YIELD_MS) return;
  lastYield = now;
  await yieldToUi();
}
