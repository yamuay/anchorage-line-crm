import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fakedb.js';
import { Engine } from '../src/engine.js';
import { handleAdmin } from '../src/admin.js';
import { runPending, runBroadcast, cleanBubbles, targetCounts } from '../src/broadcast.js';
import { broadcastPage } from '../src/broadcast-page.js';
import { convertEmoji } from '../src/emoji.js';

function setup(n = 0) {
  const calls = [], objects = new Map(), env = { DB: fakeD1(), ADMIN_PASSWORD: 'pw', PUBLIC_URL: 'https://crm.example', __sleep: false };
  env.MEDIA = {
    put: async (k, b) => { objects.set(k, b); }, delete: async (k) => objects.delete(k), createMultipartUpload: async () => ({ uploadId: 'up' }),
    resumeMultipartUpload: (k) => ({ uploadPart: async (i) => ({ partNumber: i, etag: `e${i}` }), abort: async () => {}, complete: async (p) => { objects.set(k, p); return { size: 5 }; } }),
  };
  const line = {
    calls: 0, fail: null,
    push: async (to, m, key) => { line.calls++; if (line.fail) line.fail([to], key); calls.push({ to: [to], m, key }); },
    multicast: async (to, m, key) => { line.calls++; if (line.fail) line.fail(to, key); calls.push({ to, m, key }); },
  };
  const ins = env.DB.raw.prepare('INSERT INTO users (user_id,display_name,blocked,member,store) VALUES (?,?,0,?,?)');
  for (let i = 0; i < n; i++) ins.run(`U${i}`, `客${i}`, i % 2, ['ohashi', 'hakata', null][i % 3]);
  const fresh = () => { line.calls = 0; return new Engine(env, line, () => 1000); }; // 1回の処理ごとに数え直す
  const req = (path, body, raw) => handleAdmin(new Request(`https://crm.example${path}`, {
    method: body === undefined ? 'GET' : 'POST', body: raw || body === undefined ? body : JSON.stringify(body), headers: { authorization: `Basic ${btoa('a:pw')}` },
  }), env, fresh(), line);
  const api = async (path, body, raw) => (await req(`/admin/broadcast/${path}`, body, raw)).json();
  const send = (bubbles, extra = {}) => api('send', { target: 'all', count: n, bubbles, nonce: crypto.randomUUID(), confirm: true, ...extra });
  return { env, line, calls, objects, fresh, req, api, send, q: (s) => env.DB.raw.prepare(s).all() };
}
const text = (t) => [{ type: 'text', text: t }];
const status = (m, code) => Object.assign(new Error(m), { status: code });

test('差し込みなしは500人ずつまとめて送り、複数の吹き出しと画像・動画を送れる', async () => {
  const s = setup(1201);
  const { id } = await s.send([{ type: 'text', text: '(blush)こんにちは' }, { type: 'image', url: 'https://crm.example/media/a.png', preview: 'https://crm.example/media/p.jpg' }, { type: 'video', url: 'https://crm.example/media/v.mp4' }]);
  let p; for (let i = 0; i < 6; i++) p = await s.api('run', { id });
  assert.equal(p.status, 'done'); assert.equal(p.sent, 1201);
  assert.deepEqual(s.calls.map((c) => c.to.length), [500, 500, 201]);
  const [t, i, v] = s.calls[0].m;
  assert.equal(t.text, '😊こんにちは'); assert.equal(i.previewImageUrl, 'https://crm.example/media/p.jpg'); assert.match(v.previewImageUrl, /video-preview/);
  assert.equal(s.q("SELECT COUNT(*) AS n FROM messages WHERE source='broadcast'")[0].n, 1201 * 3);
});

test('名前の差し込みは1人ずつ。通信・問い合わせの上限を守り、同時に動いても二重に送らない', async () => {
  const s = setup(100), { id } = await s.send(text('[[name]]へ [[store]]')), used = [];
  for (let i = 0; i < 6; i++) await Promise.all([0, 1].map(async () => { const e = s.fresh(); await runBroadcast(e, id); used.push(e.db.count); }));
  assert.equal(s.calls.length, 100); assert.equal(new Set(s.calls.map((c) => c.to[0])).size, 100); assert.ok(Math.max(...used) < 20);
  const of = (u) => s.calls.find((c) => c.to[0] === u).m[0].text;
  assert.equal(of('U0'), '客0さんへ アンカレッジ大橋'); assert.equal(of('U2'), '客2さんへ アンカレッジ');
  assert.equal(new Set(s.calls.map((c) => c.key)).size, 100);
  const c = setup(25), r = await c.send(text('[[coupon:trial]]')), e = c.fresh();
  await runBroadcast(e, r.id); assert.ok(e.db.count <= 45, String(e.db.count)); assert.equal(c.calls.length, 10);
});

test('店舗名だけの差し込みは店舗ごとにまとめる。定期実行でも続きを送る', async () => {
  const s = setup(30); await s.send(text('[[store]]より'));
  assert.equal(await runPending(s.fresh()), true);
  assert.equal(s.calls.length, 3); assert.equal(s.calls.flatMap((c) => c.to).length, 30);
  assert.equal(await runPending(s.fresh()), false);
});

test('二度押し・人数の変化・確認なし・使えない差し込みでは送らない', async () => {
  const s = setup(3), nonce = crypto.randomUUID();
  const a = await s.send(text('a'), { nonce }), b = await s.send(text('a'), { nonce });
  assert.ok(a.id); assert.equal(a.id, b.id); assert.equal(s.q('SELECT * FROM broadcasts').length, 1);
  const err = async (bubbles, extra) => (await s.send(bubbles, extra)).error;
  assert.match(await err(text('a'), { count: 2 }), /人数が変わりました/);
  assert.match(await err(text('a'), { confirm: false }), /チェック/);
  assert.match(await err(text('[[form2]]')), /使えない差し込み/);
  assert.match(await err(text(' ')), /空/);
  assert.match(await err(Array(6).fill({ type: 'text', text: 'a' })), /5つまで/);
  assert.match(await err([{ type: 'image', url: 'http://x/a.png' }]), /https/);
  assert.throws(() => cleanBubbles([{ type: 'x' }]));
  assert.equal(s.calls.length, 0);
});

test('通数の上限では止めて続きから再開でき、一部の失敗は残りに影響しない', async () => {
  const s = setup(10); s.line.fail = () => { throw status('429 monthly limit', 429); };
  const { id } = await s.send(text('[[name]]'));
  let p = await s.api('run', { id });
  assert.equal(p.status, 'paused'); assert.equal(p.waiting, 10); assert.equal(p.sent, 0);
  s.line.fail = ([u]) => { if (u === 'U3') throw status('400', 400); };
  assert.equal((await s.req('/admin/broadcast/control', new URLSearchParams({ id, op: 'resume' }), true)).status, 303);
  for (let i = 0; i < 2; i++) p = await s.api('run', { id });
  assert.equal(p.status, 'done'); assert.equal(p.sent, 9); assert.equal(p.failed, 1);
});

test('応答がないときは同じキーで送り直し、受付済みなら送信済みにする', async () => {
  const s = setup(1), keys = [];
  s.line.fail = (_, k) => { keys.push(k); throw keys.length === 1 ? new Error('network') : status('409', 409); };
  const { id } = await s.send(text('[[name]]')); await runBroadcast(s.fresh(), id);
  assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]); assert.equal(s.q('SELECT status FROM broadcast_recipients')[0].status, 2);
});

test('配信を始めた後にブロックした人には送らない', async () => {
  const s = setup(3), { id } = await s.send(text('a'));
  s.env.DB.raw.exec("UPDATE users SET blocked=1 WHERE user_id='U1'");
  await runBroadcast(s.fresh(), id); assert.deepEqual(s.calls[0].to, ['U0', 'U2']);
});

test('テスト送信は通知先の管理者だけに、本人の名前で届く', async () => {
  const s = setup(4);
  assert.match((await s.api('test', { bubbles: text('a') })).error, /通知を受け取る/);
  s.env.DB.raw.exec("UPDATE users SET notify=1 WHERE user_id='U2'");
  assert.deepEqual((await s.api('test', { bubbles: text('[[name]]') })).ok, ['客2']);
  assert.deepEqual(s.calls.map((c) => [c.to, c.m[0].text]), [[['U2'], '客2さん']]);
  assert.equal(s.q('SELECT * FROM broadcasts').length, 0);
});

test('下書きは書きかけでも保存・上書き・表示でき、画面に危険な文字を出さない', async () => {
  const s = setup(2), bubbles = [{ type: 'text', text: '</script><script>alert(1)</script>' }, { type: 'image', url: '' }];
  const { id } = await s.api('save', { title: '<b>', bubbles });
  assert.equal((await s.api('save', { id, title: '<b>2', bubbles })).id, id);
  const scripts = (h) => [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => new Function(m[1])); // 構文エラーがあれば失敗する
  const h = await (await s.req(`/admin/broadcast?draft=${id}`)).text();
  assert.ok(!h.includes('<script>alert')); assert.ok(h.includes('&lt;b&gt;2')); assert.match(h, /見込み客（メンバー以外）（1人）/); assert.equal(scripts(h).length, 2);
  await s.req('/admin/broadcast/delete', new URLSearchParams({ id }), true); assert.equal(s.q('SELECT * FROM broadcasts').length, 0);
  const sent = await s.send(text('a'));
  assert.equal(scripts(await broadcastPage(s.env.DB, new URL(`https://x/?id=${sent.id}`))).length, 1);
  assert.equal((await targetCounts(s.env.DB)).all, 2);
});

test('アップロードは中身で種類を確かめ、公開できる名前で保存する', async () => {
  const s = setup(), png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.match((await s.api('upload?step=image', png, true)).url, /^https:\/\/crm\.example\/media\/bc-[0-9a-f]{32}\.png$/); assert.equal(s.objects.size, 1);
  assert.match((await s.api('upload?step=image', '<html>xxxxxxxx', true)).error, /JPEG/);
  const { key, id } = await s.api('upload?step=start&size=100', '', true);
  const part = (b) => s.api(`upload?step=part&key=${key}&id=${id}&n=1`, b, true);
  assert.match((await part('0000ftypqt  ')).error, /MP4/); assert.equal((await part('0000ftypisom')).partNumber, 1);
  assert.match((await s.api(`upload?step=done&key=${key}&id=${id}`, { parts: [] })).url, /\.mp4$/);
  assert.ok((await s.api('upload?step=part&key=import/x&id=1&n=1', 'a', true)).error); assert.match((await s.api('upload?step=start&size=999999999', '', true)).error, /200MB/);
});

test('追加した絵文字を変換し、知らない名前はそのまま残す', () => assert.equal(convertEmoji('(fire)(snowman)(ANCHORAGE)'), '🔥⛄(ANCHORAGE)'));
