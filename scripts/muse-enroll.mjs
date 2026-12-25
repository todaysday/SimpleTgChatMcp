// Independent, opt-in enrollment client. Experimental: Meta's native login
// and mint endpoints are not part of the published Gadget SDK contract.
import { randomBytes, randomUUID } from 'node:crypto';

const WEB = 'https://muse.ai';
const API = 'https://hatch-api.meta.ai';
const APP = 1503079994796347;

export async function enrollDevice({ contact, region, sdkToken, promptCode, selectMethod, request = fetch }) {
  const cookies = new Map();
  const flow = randomUUID();
  let csrf;
  const nodeId = `gadget-${randomBytes(3).toString('hex')}`;
  async function call(origin, path, input, authorization) {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (origin === WEB) {
      headers.Origin = WEB;
      headers.Referer = `${WEB}/`;
      headers['X-Hatch-Waterfall-Id'] = flow;
      if (csrf) headers['X-Hatch-CSRF-Token'] = csrf;
      if (cookies.size) headers.Cookie = [...cookies].map(([k,v]) => `${k}=${v}`).join('; ');
    } else {
      headers.Authorization = `Bearer ${authorization}`;
      headers['X-API-Version'] = '1.0.0';
    }
    const r = await request(origin + path, { method: 'POST', headers, body: JSON.stringify(input), redirect: 'error', signal: AbortSignal.timeout(20_000) });
    if (origin === WEB) {
      for (const raw of r.headers.getSetCookie()) {
        const pair = raw.split(';', 1)[0], at = pair.indexOf('=');
        if (at > 0) cookies.set(pair.slice(0, at), pair.slice(at + 1));
      }
    }
    if (!r.ok) throw new Error(`Meta rejected ${path.split('/').at(-1)} (HTTP ${r.status}). Use the official pairing method if this persists.`);
    const raw = await r.text();
    if (raw.length > 128_000) throw new Error('Unexpected Meta response');
    let data;
    try { data = raw ? JSON.parse(raw) : {}; } catch { throw new Error('Unexpected Meta response'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Unexpected Meta response');
    if (origin === WEB && typeof data.csrf_token === 'string') csrf = data.csrf_token;
    if (data.checkpoint_required || data.checkpoint_url || data.reactivation_required || data.account_selection_required) {
      throw new Error('Complete the account check directly in the official Muse app; no checkpoint bypass is supported.');
    }
    return data;
  }
  const native = (step, data = {}) => call(WEB, `/api/auth/native/${step}`, data);
  const reset = await native('restart');
  if (!csrf) throw new Error('Muse did not start a supported login session');
  const ready = reset.flow_state === 'new' ? await native('start') : reset;
  if (ready.flow_state !== 'started') throw new Error('Unsupported Muse login session');
  const otp = await native('send-otp', { contact_point: contact, ...(region ? { region } : {}) });
  if (otp.registration_state !== 'otp_sent') throw new Error('This account does not offer OTP login. Use official Bluetooth pairing instead; this tool does not request passwords.');
  const code = await promptCode('Enter the Muse login code');
  let proof = await native('confirm-otp', { otp_code: code, return_to: '/' });
  if (proof.two_factor_required) {
    const methods = (Array.isArray(proof.two_factor_methods) ? proof.two_factor_methods : []).filter(m =>
      m && typeof m.method_id === 'string' && typeof m.method_type === 'string' && /^(SMS|TOTP|AUTHENTICATOR|AUTHENTICATOR_APP)$/i.test(m.method_type));
    if (!methods.length) throw new Error('This second factor is not supported. Use the official Muse app.');
    const selected = await selectMethod(methods.map(m => m.method_type));
    const method = methods[selected];
    if (!method) throw new Error('Invalid second factor selection');
    if (/^SMS$/i.test(method.method_type)) await native('two-factor-send-code', { method_id: method.method_id });
    proof = await native('two-factor', { code: await promptCode('Enter the second-factor code'), method_id: method.method_id, remember_device: false });
  }
  const loginProof = proof.auth_meta_session?.frl_access_token;
  if (typeof loginProof !== 'string' || !loginProof || proof.two_factor_required) throw new Error('Muse login was not completed');
  const account = await call(API, '/hatch/login', { frl_access_token: loginProof }, loginProof);
  if (typeof account.access_token !== 'string' || !account.access_token) throw new Error('Meta did not issue an authorized account session');
  const issued = await call(API, '/hatch/device_token/mint', { device_id: nodeId, sdk_token: sdkToken, abra_device_app_fbid: APP }, account.access_token);
  const device = issued.payload ?? issued;
  if (typeof device.refresh_token !== 'string' || !device.refresh_token) throw new Error('Meta did not issue a Gadget credential');
  // Nothing account-scoped crosses to the hosting service.
  return { node_id: nodeId, refresh_token: device.refresh_token };
}
