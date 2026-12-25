import { randomUUID } from 'node:crypto';

// One short-lived, explicitly authorized enrollment. No account credential is
// persisted, sent to the caller, or written to logs. All network requests use
// the existing fixed-host enrollment client.
export function createWebEnrollment({ enroll, install, ttlMs = 10 * 60_000 }) {
  let active;
  const publicState = s => s ? { id: s.id, stage: s.stage, prompt: s.prompt, methods: s.methods, error: s.error } : { stage: 'idle' };
  const expire = s => {
    if (s.stage === 'paired' || s.stage === 'failed') return;
    s.abort.abort();
    const reject = s.reject;
    s.stage = 'failed'; s.error = 'Enrollment expired.'; s.answer = undefined; s.reject = undefined;
    reject?.(new Error('Enrollment expired'));
  };
  const fail = (s, err) => {
    if (s.stage === 'failed') return;
    s.stage = 'failed'; s.prompt = undefined; s.methods = undefined;
    // Only known, non-secret messages are exposed; upstream bodies are never included.
    const message = err instanceof Error ? err.message : '';
    s.error = /^Meta rejected [a-z-]+ \(HTTP \d+\)\./.test(message) ? message :
      /^(This account does not offer OTP login|Complete the account check directly|This second factor is not supported)/.test(message) ? message : 'Enrollment failed. Check the SDK/Redis configuration and use the official pairing method if needed.';
  };
  const query = (s, stage, prompt, methods) => new Promise((resolve, reject) => {
    if (s.abort.signal.aborted) return reject(new Error('Enrollment expired'));
    s.stage = stage; s.prompt = prompt; s.methods = methods; s.answer = resolve; s.reject = reject;
  });
  return {
    start(contact, sdkToken) {
      if (active && !['paired', 'failed'].includes(active.stage)) return { ...publicState(active), conflict: true };
      const s = { id: randomUUID(), stage: 'working', abort: new AbortController() };
      active = s;
      const timer = setTimeout(() => expire(s), ttlMs); timer.unref?.();
      void Promise.resolve().then(async () => {
        const pairing = await enroll({ contact, region: '', sdkToken,
          promptCode: text => query(s, 'code', text),
          selectMethod: methods => query(s, 'method', 'Choose second factor', methods),
          request: (url, options) => fetch(url, { ...options, signal: AbortSignal.any([options.signal, s.abort.signal]) }),
        });
        if (s.abort.signal.aborted) throw new Error('Enrollment expired');
        const result = await install(pairing, false);
        if (result !== 'paired') throw new Error('Gadget installation failed');
        s.stage = 'paired'; s.prompt = undefined; s.methods = undefined;
      }).catch(e => fail(s, e)).finally(() => { clearTimeout(timer); s.answer = undefined; s.reject = undefined; });
      return publicState(s);
    },
    status(id) { return active && active.id === id ? publicState(active) : { stage: 'idle' }; },
    answer(id, value) {
      const s = active;
      if (!s || s.id !== id || !s.answer) return null;
      if (s.stage === 'code' && (typeof value !== 'string' || !/^[0-9A-Za-z -]{4,32}$/.test(value))) return null;
      if (s.stage === 'method' && (!Number.isInteger(value) || value < 0 || value >= s.methods.length)) return null;
      const answer = s.answer; s.answer = undefined; s.reject = undefined;
      s.stage = 'working'; s.prompt = undefined; s.methods = undefined; answer(value);
      return publicState(s);
    },
  };
}
