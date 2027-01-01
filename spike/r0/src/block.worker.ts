/// <reference lib="webworker" />
// Trusted fixture: blocks the worker thread so the parent watchdog can be tested.
self.onmessage = () => {
  const start = Date.now();
  while (Date.now() - start < 60_000) {
    // Intentionally busy-wait. This is host JS, not guest code.
  }
};
