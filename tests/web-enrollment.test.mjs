import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWebEnrollment } from '../lib/web-enrollment.mjs';
const tick = () => new Promise(r => setImmediate(r));
test('OTP enrollment is isolated and only persists a dedicated device credential', async () => {
  let saved;
  const e = createWebEnrollment({ enroll: async ({promptCode}) => { assert.equal(await promptCode('code'), '123456'); return {node_id:'gadget-123abc',refresh_token:'device'}; }, install: async (p, replace) => { saved=p; assert.equal(replace,false); return 'paired'; } });
  const start = e.start('a@example.test','mgst_test'); await tick();
  assert.equal(e.status(start.id).stage,'code');
  assert.equal(e.start('b@example.test','mgst_test').conflict,true);
  assert.equal(e.answer('wrong','123456'),null); assert.equal(e.answer(start.id,'x'),null);
  e.answer(start.id,'123456'); await tick(); assert.deepEqual(saved,{node_id:'gadget-123abc',refresh_token:'device'});
  const result = e.status(start.id); assert.equal(result.stage,'paired'); assert(!JSON.stringify(result).includes('refresh_token'));
});
test('upstream rejection is bounded and no credential is saved', async () => {
  const e = createWebEnrollment({enroll: async () => {throw new Error('Meta rejected restart (HTTP 403). Use the official pairing method if this persists.');}, install:async () => {assert.fail();}});
  const start = e.start('a@example.test','mgst_test'); await tick();
  assert.equal(e.status(start.id).stage,'failed'); assert.match(e.status(start.id).error,/HTTP 403/);
});
