// Gemini 呼叫：暫時性錯誤時先換備援模型（兩個模型的免費額度分開計算），再指數退避重試
const FALLBACK_MODEL = {
  'gemini-3.5-flash-lite': 'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite': 'gemini-3.5-flash-lite',
};

function usesGoogleSearch(params) {
  return (params.config?.tools || []).some(tool => tool.googleSearch);
}

function isTemporaryError(message) {
  return /429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|high demand|timeout/.test(message);
}

function withTimeout(promise, timeoutMs) {
  if (timeoutMs === null) return promise;
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`Gemini timeout after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

function createGeminiWithRetry({ generate, sleep = ms => new Promise(r => setTimeout(r, ms)), log = console.log }) {
  return async function geminiWithRetry(params, retries = 5, delayMs = 4000, timeoutMs = null) {
    let current = params;
    let switched = false;
    for (let i = 0; i < retries; i++) {
      try {
        return await withTimeout(generate(current), timeoutMs);
      } catch (e) {
        const errMsg = e.message || '';
        const quotaExhausted = errMsg.includes('You exceeded your current quota');
        const fallback = FALLBACK_MODEL[current.model];
        const canSwitch = !switched && fallback && !usesGoogleSearch(current);
        if ((isTemporaryError(errMsg) || quotaExhausted) && canSwitch && i < retries - 1) {
          log(`⏳ ${current.model} 暫時不可用，改用 ${fallback} 重試... (錯誤: ${errMsg.trim()})`);
          current = { ...current, model: fallback };
          switched = true;
          continue;
        }
        if (isTemporaryError(errMsg) && !quotaExhausted && i < retries - 1) {
          log(`⏳ Gemini API 暫時不可用，等待 ${delayMs / 1000} 秒後自動重試... (第 ${i + 1} 次，錯誤: ${errMsg.trim()})`);
          await sleep(delayMs);
          delayMs *= 2;
          continue;
        }
        throw e;
      }
    }
  };
}

function createHedgedGemini({
  generate, hedgeAfterMs = 2500, timeoutMs = 9000, log = console.log,
  setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout,
}) {
  return function hedgedGemini(params) {
    return new Promise((resolve, reject) => {
      const fallback = usesGoogleSearch(params) ? null : FALLBACK_MODEL[params.model];
      let done = false;
      let hedgeStarted = false;
      let started = 0;
      let failed = 0;
      let lastError;
      const timers = [];

      const finish = (fn, value) => {
        if (done) return;
        done = true;
        timers.forEach(clearTimeoutFn);
        fn(value);
      };
      const start = p => {
        started++;
        new Promise(r => r(generate(p))).then(
          result => finish(resolve, result),
          err => onFailure(err),
        );
      };
      const startHedge = reason => {
        if (done || hedgeStarted || !fallback) return;
        hedgeStarted = true;
        log(`⏳ ${params.model} ${reason}，同時改問 ${fallback}`);
        start({ ...params, model: fallback });
      };
      function onFailure(err) {
        if (done) return;
        failed++;
        lastError = err;
        const message = err?.message || '';
        if (isTemporaryError(message) || message.includes('You exceeded your current quota')) startHedge('暫時不可用');
        if (failed >= started) finish(reject, lastError);
      }

      timers.push(setTimeoutFn(() => startHedge('回應偏慢'), hedgeAfterMs));
      timers.push(setTimeoutFn(
        () => finish(reject, new Error(`Gemini timeout after ${timeoutMs}ms`)),
        timeoutMs,
      ));
      start(params);
    });
  };
}

module.exports = { createGeminiWithRetry, createHedgedGemini, FALLBACK_MODEL };
