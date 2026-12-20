import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { fakeD1 } from './fakedb.js';
import { monthly } from '../src/extras.js';

const env = () => ({ DB: fakeD1(), PUBLIC_URL: 'https://step.example', ADMIN_PASSWORD: 'pw', LINE_CHANNEL_ACCESS_TOKEN: 't', __sleep: false });
const auth = { authorization: 'Basic ' + btoa('owner:pw') };
const ctx = { waitUntil() {} };
const DAY = 86400e3;

async function setup() {
  const e = env(), now = Date.now();
  await e.DB.prepare("INSERT INTO users (user_id, display_name, followed_at) VALUES ('U1','テスト',?)").bind(now).run();
  const add = (token, kind, issued, expires, used) => e.DB.prepare('INSERT INTO coupons (token,user_id,kind,issued_at,expires_at,used_at) VALUES (?,?,?,?,?,?)').bind(token, 'U1', kind, issued, expires, used).run();
  await add('used0000', 'trial', now - 3 * DAY, now + 3 * DAY, now - DAY);
  await add('expired0', 'join', now - 20 * DAY, now - 6 * DAY, null);
  await add('live0000', 'trial', now - DAY, now + 5 * DAY, null);
  return e;
}
const get = (e) => worker.fetch(new Request('https://step.example/admin/user/U1', { headers: auth }), e, ctx).then((r) => r.text());

test('友だち詳細にクーポンの発行・期限・状態を1行ずつ表示する', async () => {
  const body = await get(await setup());
  assert.match(body, /<b>クーポン<\/b>/);
  assert.match(body, /使用済み（/);
  assert.match(body, /期限切れ/);
  assert.match(body, /未使用 <form/);
  assert.equal((body.match(/href="\/c\//g) || []).length, 3);
});

test('管理画面から使用済みにでき、集計の「体験クーポン使用」と一致する', async () => {
  const e = await setup();
  const post = (token) => worker.fetch(new Request('https://step.example/admin/user/U1', { method: 'POST', body: new URLSearchParams({ op: 'coupon_use', token }), headers: { ...auth, origin: 'https://step.example' } }), e, ctx).then((r) => r.text());
  assert.match(await post('live0000'), /クーポンを使用済みにしました/);
  assert.match(await post('expired0'), /使用済みか、期限が切れています/);
  const rows = (await e.DB.prepare('SELECT token FROM coupons WHERE used_at IS NOT NULL ORDER BY token').all()).results.map((r) => r.token);
  assert.deepEqual(rows, ['live0000', 'used0000']);
  const ev = await e.DB.prepare("SELECT detail FROM events WHERE kind='coupon_used'").first();
  assert.match(ev.detail, /^trial \(オーナー\)$/);
  // 集計は人数。同じ人が2枚使っても1人
  const used = (await monthly(e.DB, Date.now())).reduce((n, r) => n + r.trial_used, 0);
  assert.ok(used >= 1);
});
