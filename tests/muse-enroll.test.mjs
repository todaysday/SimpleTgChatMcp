import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enrollDevice } from '../scripts/muse-enroll.mjs';

function fixture(overrides = {}) {
  const calls = [];
  const mock = {
    restart: { flow_state: 'new', csrf_token: 'csrf1' },
    start: { flow_state: 'started', csrf_token: 'csrf2' },
    'send-otp': { registration_state: 'otp_sent' },
    'confirm-otp': { auth_meta_session: { frl_access_token: 'account-proof' } },
    login: { access_token: 'account-access' },
    mint: { payload: { refresh_token: 'device-refresh', access_token: 'device-access' } },
    ...overrides,
  };
  const request = async (url, options) => {
    const path = new URL(url).pathname.split('/').at(-1);
    calls.push({ url, path, ...options, body: JSON.parse(options.body) });
    assert.equal(options.redirect, 'error');
    assert(Object.hasOwn(mock, path));
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (path === 'restart') headers.append('Set-Cookie', 'sid=abc; Secure; HttpOnly');
    return new Response(JSON.stringify(mock[path]), { headers });
  };
  return { calls, options: { contact: 'user@example.test', sdkToken: 'mgst_test', promptCode: async () => '123456', selectMethod: async () => 0, request } };
}

test('OTP enrollment issues a distinct Gadget; account tokens never appear in returned credentials', async () => {
  const { calls, options } = fixture();
  const result = await enrollDevice(options);
  assert.match(result.node_id, /^gadget-[a-f0-9]{6}$/);
  assert.deepEqual(Object.keys(result).sort(), ['node_id', 'refresh_token']);
  assert.equal(result.refresh_token, 'device-refresh');
  assert.deepEqual(calls.map(c => c.path), ['restart', 'start', 'send-otp', 'confirm-otp', 'login', 'mint']);
  assert.equal(calls[1].headers.Cookie, 'sid=abc');
  assert.equal(calls[2].headers['X-Hatch-CSRF-Token'], 'csrf2');
  assert.equal(calls[4].headers.Cookie, undefined);
  assert.equal(calls[5].body.device_id, result.node_id);
  assert.equal(calls[5].headers.Authorization, 'Bearer account-access');
});
test('supported second factor is completed before a device is minted', async () => {
  const { calls, options } = fixture({
    'confirm-otp': { two_factor_required: true, two_factor_methods: [{ method_id: '1', method_type: 'SMS' }] },
    'two-factor-send-code': {},
    'two-factor': { auth_meta_session: { frl_access_token: 'account-proof' } },
  });
  await enrollDevice(options);
  assert.deepEqual(calls.map(c => c.path).slice(3), ['confirm-otp', 'two-factor-send-code', 'two-factor', 'login', 'mint']);
});
test('password-only accounts and checkpoints stop without minting credentials', async () => {
  for (const overrides of [
    { 'send-otp': { registration_state: 'password_required' } },
    { 'confirm-otp': { checkpoint_required: true } },
    { 'confirm-otp': { two_factor_required: true, two_factor_methods: [] } },
  ]) {
    const { calls, options } = fixture(overrides);
    await assert.rejects(enrollDevice(options));
    assert(!calls.some(c => c.path === 'mint' || c.path === 'login'));
  }
});
