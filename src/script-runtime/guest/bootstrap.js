(() => {
  const hostLog = globalThis.__hostLog;
  const defineProperty = Object.defineProperty;
  function write(level) {
    return function () {
      hostLog(level, ...arguments);
    };
  }
  const consoleObj = {
    log: write('log'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
  };
  defineProperty(globalThis, 'console', { value: consoleObj, writable: false, configurable: false });
  try { delete globalThis.__hostLog; } catch (error) {}
})();
