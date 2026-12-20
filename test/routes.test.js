import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { fakeD1 } from './fakedb.js';

const env = () => ({ DB: fakeD1(), PUBLIC_URL: 'https://step.example', ADMIN_PASSWORD: 'pw', LINE_CHANNEL_ACCESS_TOKEN: 't', __sleep: false });
const auth = { authorization: 'Basic ' + btoa('owner:pw') };
const ctx = { waitUntil() {} };

for (const p of ['/admin/dashboard', '/admin/scenarios', '/admin/automation', '/admin/rules', '/admin/richmenu']) {
  test(`${p} は友だち一覧に化けずに404`, async () => {
    const res = await worker.fetch(new Request(`https://step.example${p}`, { headers: auth }), env(), ctx);
    assert.equal(res.status, 404);
    const body = await res.text();
    assert.ok(body.includes('ページが見つかりません'));
    assert.ok(!body.includes('名前で検索'));
  });
}

test('履歴取り込みの再実行：失敗したファイルを待ちに戻す（オーナーのみ）', async () => {
  const e = env();
  await e.DB.prepare("INSERT INTO import_chunks (key, n, status, attempts, error) VALUES ('c1', 500, 'error', 3, 'x')").run();
  const res = await worker.fetch(new Request('https://step.example/admin/import/retry', { method: 'POST', body: new URLSearchParams(), headers: { ...auth, origin: 'https://step.example' } }), e, ctx);
  assert.equal(res.status, 303);
  const row = await e.DB.prepare("SELECT status, attempts, error FROM import_chunks WHERE key='c1'").first();
  assert.deepEqual({ ...row }, { status: 'pending', attempts: 0, error: null });
});
