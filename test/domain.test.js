import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { legacyRedirect } from '../src/index.js';
import { fakeD1 } from './fakedb.js';

const env = () => ({ DB: fakeD1(), PUBLIC_URL: 'https://step.anchorage.asia', LEGACY_HOSTS: 'crm.anchorage.asia', LINE_CHANNEL_SECRET: 's', ADMIN_PASSWORD: 'pw', __sleep: false });
const ctx = { waitUntil() {} };

test('旧URLは正URLへパスとクエリを保って301', async () => {
  const res = await worker.fetch(new Request('https://crm.anchorage.asia/admin/user/abc?x=1&y=2'), env(), ctx);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), 'https://step.anchorage.asia/admin/user/abc?x=1&y=2');
});

test('旧URLの /webhook は転送せずに処理する（LINEは転送を追わない）', async () => {
  const res = await worker.fetch(new Request('https://crm.anchorage.asia/webhook', { method: 'POST', body: '{}', headers: { 'x-line-signature': 'bad' } }), env(), ctx);
  assert.equal(res.status, 401); // 署名検証まで到達している
});

test('正URLでは転送しない', () => {
  assert.equal(legacyRedirect(new URL('https://step.anchorage.asia/admin'), env()), null);
  assert.equal(legacyRedirect(new URL('https://anchorage-line-crm.anchorage-line-crm.workers.dev/admin'), env()), null);
});

test('/ は /admin へ302', async () => {
  const res = await worker.fetch(new Request('https://step.anchorage.asia/'), env(), ctx);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), 'https://step.anchorage.asia/admin');
});

test('旧URLの / は step の / へ301（その後 /admin へ）', async () => {
  const res = await worker.fetch(new Request('https://crm.anchorage.asia/'), env(), ctx);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), 'https://step.anchorage.asia/');
});
