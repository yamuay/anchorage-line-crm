// 切替で必ず使う入口の回帰テスト（STEP-016 B7）：入会QR・クーポン・Webhook の署名・定期実行・切り戻し・書き出し
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/index.js';
import { KEYWORDS } from '../src/config/content.js';
import { buildCutover } from '../scripts/lib/cutover.mjs';
import { convertAll } from '../scripts/lib/proline.mjs';
import { fakeD1 } from './fakedb.js';

const B = 'https://step.example', jobs = [], ctx = { waitUntil: (p) => jobs.push(p) };
const env = () => ({ DB: fakeD1(), PUBLIC_URL: B, LINE_OA_ID: '@anchoragekick', LINE_CHANNEL_SECRET: 's', LINE_CHANNEL_ACCESS_TOKEN: 't', ADMIN_PASSWORD: 'pw', __sleep: false });
const settle = async () => { while (jobs.length) await jobs.shift(); };
// LINE への通信は偽物にして、送った内容だけを控える
async function withLine(f) {
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (url, o = {}) => { sent.push([o.method || 'GET', String(url).replace('https://api.line.me/v2/bot', ''), o.body && JSON.parse(o.body)]); return Response.json({ displayName: 'テスト' }); };
  try { await f(sent); } finally { globalThis.fetch = real; }
}

test('入会QR: 4店舗とも本番アカウントのトークが、その店舗の申込キーワード入りで開く。知らない店舗は404', async () => {
  for (const [store, name] of Object.entries({ ohashi: '大橋', hakata: '博多', arae: '荒江', nagahama: '長浜' })) {
    const r = await worker.fetch(new Request(`${B}/j/${store}`), env(), ctx);
    assert.equal(r.status, 302);
    const [base, q] = r.headers.get('location').split('/?'), kw = decodeURIComponent(q);
    assert.equal(base, 'https://line.me/R/oaMessage/%40anchoragekick');
    assert.ok(kw.includes(name)); assert.ok(Object.hasOwn(KEYWORDS, kw), kw);
  }
  assert.equal((await worker.fetch(new Request(`${B}/j/unknown`), env(), ctx)).status, 404);
});

test('クーポン: 開いただけでは使用済みにならず、ボタンで1回だけ使用済みになる。期限切れは使えない', async () => {
  const e = env(), now = Date.now(), used = async (t) => (await e.DB.prepare('SELECT used_at FROM coupons WHERE token=?').bind(t).first()).used_at;
  for (const [t, exp] of [['live', now + 86400e3], ['old', now - 1]]) await e.DB.prepare("INSERT INTO coupons (token,user_id,kind,issued_at,expires_at) VALUES (?,'U1','trial',0,?)").bind(t, exp).run();
  const go = (t, method = 'GET') => worker.fetch(new Request(`${B}/c/${t}${method === 'POST' ? '/use' : ''}`, { method }), e, ctx);
  assert.match(await (await go('live')).text(), /スタッフ用：使用済みにする/); assert.equal(await used('live'), null);
  assert.match(await (await go('live', 'POST')).text(), /使用済み（/);
  const first = await used('live'); assert.ok(first); await go('live', 'POST'); assert.equal(await used('live'), first);
  assert.match(await (await go('old', 'POST')).text(), /有効期限が切れました/); assert.equal(await used('old'), null);
  assert.equal((await go('none')).status, 404);
});

test('Webhook: 正しい署名だけを処理し、署名が無い・違うときは401で何もしない', async () => {
  const e = env(), body = JSON.stringify({ events: [{ type: 'follow', source: { userId: 'U1' }, replyToken: 'r', timestamp: 1 }] });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('s'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sign = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))));
  const post = (h) => worker.fetch(new Request(`${B}/webhook`, { method: 'POST', body, headers: h }), e, ctx);
  const users = async () => (await e.DB.prepare('SELECT COUNT(*) AS n FROM users').first()).n;
  await withLine(async (sent) => {
    for (const h of [{}, { 'x-line-signature': 'bad' }]) { assert.equal((await post(h)).status, 401); await settle(); }
    assert.equal(await users(), 0); assert.equal(sent.length, 0);
    assert.equal((await post({ 'x-line-signature': sign })).status, 200); await settle();
    assert.equal(await users(), 1); assert.ok(sent.some(([, p]) => p === '/message/push')); // あいさつが届く
  });
});

test('定期実行と切り戻し: 止めると、シナリオも一斉配信も送らない。1人あての予約送信は残る', async () => {
  const e = env(), now = Date.now(), run = (sql) => e.DB.raw.exec(sql);
  run(`INSERT INTO users (user_id,display_name,blocked,updated_at) VALUES ('U1','A',0,1)`);
  run(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('U1','44',0,1,'active',1)`);
  const bubbles = JSON.stringify([{ type: 'text', text: '配信' }]);
  for (const [s, n] of [['scheduled', 'a'], ['sending', 'b'], ['draft', 'c'], ['done', 'd']]) run(`INSERT INTO broadcasts (status,title,bubbles,target,nonce,send_at,created_at,updated_at) VALUES ('${s}','x','${bubbles}','all','${n}',1,1,1)`);
  run(`INSERT INTO broadcast_recipients (broadcast_id,user_id) VALUES (2,'U1')`);
  run(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','個別',${now + 3600e3},1)`);
  const { files } = buildCutover({ contacts: [], rooms: {} }, convertAll({ contacts: [], rooms: {} }), { until: 0, now });
  for (let i = 0; i < 2; i++) run(files['stop.sql']); // 2回流しても同じ
  assert.deepEqual((await e.DB.prepare('SELECT status FROM broadcasts ORDER BY id').all()).results.map((r) => r.status), ['draft', 'paused', 'draft', 'done']);
  await withLine(async (sent) => {
    await worker.scheduled({}, e, ctx); await settle();
    assert.deepEqual(sent.filter(([, p]) => p.startsWith('/message/')), []);
    assert.equal((await e.DB.prepare('SELECT status FROM scheduled_messages').first()).status, 'waiting');
    run(files['4-start.sql']); await worker.scheduled({}, e, ctx); await settle();
    assert.equal(sent.filter(([, p]) => p === '/message/push').length, 1); // 再開すると続きから送る
  });
});

// ---------- プロラインの書き出し（ブラウザに貼るスクリプト） ----------
const id = (n) => `U${String(n).padStart(32, '0')}`;
const contacts = [1, 2, 3].map((n) => ({ id: `c${n}`, displayName: `N${n}`, is_follow: n !== 3, profile_url: `https://x/image_${id(n)}.png`, social_tags: [{ name: n === 1 ? '大橋' : '見込み客' }], secret: 'x' }));
const chats = (n) => [{ id: Math.random(), message_type: 'text', content: `a${n}`, created_at: `2027/01/0${n} 10:00:00`, message_template_id: 'GdPXear79E' },
  { id: Math.random(), message_type: 'imagemap', content: '', created_at: `2027/01/0${n} 11:00:00`, message_object: { type: 'imagemap', baseUrl: 'https://x/y' } }];
async function browser(handler, f) {
  const real = globalThis.fetch, log = console.log, err = console.error;
  globalThis.__exportWait = 0; globalThis.fetch = async (p) => handler(new URL(p, 'https://autosns.jp')); console.log = () => {}; console.error = () => {};
  try { (0, eval)(readFileSync(new URL('../scripts/export-proline.browser.js', import.meta.url), 'utf8')); await f(globalThis.exportProline); } finally { globalThis.fetch = real; console.log = log; console.error = err; delete globalThis.exportProline; delete globalThis.__exportWait; }
}
const site = ({ roomsIgnorePage = false } = {}) => (u) => {
  const p = Number(u.searchParams.get('page'));
  if (u.pathname === '/api/chat/contact/paginate') return Response.json({ data: contacts.slice((p - 1) * 2, p * 2) });
  const n = Number(u.pathname.match(/room\/c(\d)/)[1]);
  return Response.json({ chats: { data: roomsIgnorePage || p === 1 ? chats(n) : [] } });
};

test('書き出し: 全ページを読み、取り込みにそのまま使える。必要のない項目は残さない', async () => {
  for (const o of [{}, { roomsIgnorePage: true }]) await browser(site(o), async (x) => {
    const r = await x.run(); assert.deepEqual(r.問題, []); assert.equal(r.件数.履歴, 6);
    const text = x.parts().join(''), data = JSON.parse(text), c = convertAll(data);
    assert.ok(!text.includes('secret')); assert.equal(typeof data.rooms.c1[1].message_object, 'string');
    assert.equal(c.users.length, 3); assert.equal(c.messages.length, 6); assert.equal(c.users[0].store, 'ohashi'); assert.equal(c.users[2].blocked, 1);
  });
});

test('書き出し: 一時的な失敗はやり直し、読めない部屋が残れば保存を止め、再実行で続きから進む。ログイン切れはすぐ止まる', async () => {
  let broken = true, once = true, calls = 0; const ok = site();
  await browser((u) => {
    calls++;
    if (once) { once = false; return new Response('', { status: 503 }); }
    return broken && u.pathname.includes('/c2/') ? new Response('', { status: 500 }) : ok(u);
  }, async (x) => {
    assert.match((await x.run()).問題.join(), /履歴を読めていない人が 1 人/); assert.equal(x.save().問題.length, 1);
    broken = false; calls = 0; assert.deepEqual((await x.run()).問題, []); assert.equal(calls, 2); // 残りの1部屋だけ
  });
  await browser(() => new Response('', { status: 401 }), async (x) => { await assert.rejects(x.run(), /ログインし直して/); });
});

test('増えた履歴: --after を2つ付けると、どちらのフォルダにも無いものだけになる', () => {
  const dir = mkdtempSync(join(tmpdir(), 'after-')), day = (n) => ({ message_type: 'text', content: `m${n}`, created_at: `2027/01/0${n} 10:00:00` });
  const cut = (n, ...after) => {
    writeFileSync(join(dir, `${n}.json`), JSON.stringify({ contacts: [contacts[0]], rooms: { c1: Array.from({ length: n }, (_, i) => day(i + 1)) } }));
    execFileSync(process.execPath, ['scripts/import-proline.mjs', join(dir, `${n}.json`), '--chunks', join(dir, `d${n}`), '--prefix', `d${n}`, ...after.flatMap((a) => ['--after', join(dir, a)])], { cwd: new URL('..', import.meta.url), stdio: 'ignore' });
    return JSON.parse(readFileSync(join(dir, `d${n}`, 'manifest.json'), 'utf8')).reduce((s, c) => s + c.n, 0);
  };
  try { assert.deepEqual([cut(1), cut(3, 'd1'), cut(4, 'd1', 'd3')], [1, 2, 1]); } finally { rmSync(dir, { recursive: true, force: true }); }
});
