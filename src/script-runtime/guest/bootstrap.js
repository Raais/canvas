(() => {
  const hostLog = globalThis.__hostLog;
  const defineProperty = Object.defineProperty;
  const maxArgs = 32;
  function write(level) {
    return function () {
      const argc = arguments.length > maxArgs ? maxArgs : arguments.length;
      const forwarded = [];
      for (let i = 0; i < argc; i += 1) forwarded[i] = arguments[i];
      if (arguments.length > maxArgs) forwarded[argc] = '[console arguments truncated]';
      switch (forwarded.length) {
        case 0: return hostLog(level);
        case 1: return hostLog(level, forwarded[0]);
        case 2: return hostLog(level, forwarded[0], forwarded[1]);
        case 3: return hostLog(level, forwarded[0], forwarded[1], forwarded[2]);
        case 4: return hostLog(level, forwarded[0], forwarded[1], forwarded[2], forwarded[3]);
        default: return hostLog(level, ...forwarded);
      }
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
