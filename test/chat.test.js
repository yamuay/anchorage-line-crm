import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fakedb.js';
import { Engine } from '../src/engine.js';
import { handleAdmin } from '../src/admin.js';
import { createBroadcast, runBroadcast } from '../src/broadcast.js';
import worker from '../src/index.js';

const T = Date.UTC(2026, 11, 19, 1, 0);
function setup() {
  const calls = { push: [], reply: [], multicast: [], content: [] };
  const store = new Map();
  const MEDIA = {
    head: async (k) => store.get(k) ?? null,
    put: async (k, body, o) => { store.set(k, { data: await new Response(body).text(), ...o }); },
    get: async (k) => { const o = store.get(k); return o ? { body: o.data, size: o.data.length, httpMetadata: o.httpMetadata } : null; },
    delete: async (k) => { store.delete(k); },
  };
  const line = {
    push: async (to, m) => { if (line.fail) throw Object.assign(new Error('LINE 429'), { status: 429 }); calls.push.push({ to, m }); },
    reply: async (t, m) => calls.reply.push(m),
    multicast: async (to, m) => calls.multicast.push({ to, m }),
    profile: async () => ({ displayName: 'テスト' }),
    linkMenu: async () => {},
    content: async (id) => { calls.content.push(id); return new Response('JPEGDATA', { headers: { 'content-type': 'image/jpeg' } }); },
  };
  const env = { DB: fakeD1(), MEDIA, ADMIN_PASSWORD: 'test-pass', PUBLIC_URL: 'https://crm.example', __sleep: false };
  const engine = new Engine(env, line, () => T);
  const admin = (path, form, headers = {}) => handleAdmin(new Request(`https://crm.example${path}`, {
    method: form ? 'POST' : 'GET', body: form ? new URLSearchParams(form.op === 'reply' ? { nonce: crypto.randomUUID(), ...form } : form) : undefined,
    headers: { authorization: `Basic ${btoa('a:test-pass')}`, ...headers },
  }), env, engine, line);
  const rows = async (where = '1=1') => (await env.DB.prepare(`SELECT * FROM messages WHERE ${where} ORDER BY id`).all()).results;
  const say = (userId, message, extra = {}) => engine.handleEvent({ type: 'message', source: { userId }, replyToken: 'r', timestamp: T, message, ...extra });
  return { calls, store, line, env, engine, admin, rows, say };
}

test('届いたメッセージを保存し、再送されても二重にしない', async () => {
  const { say, rows, calls, store } = setup();
  const long = 'あ'.repeat(1000);
  await say('U1', { id: '1', type: 'text', text: long });
  await say('U1', { id: '1', type: 'text', text: long });
  await say('U1', { id: '2', type: 'image' });
  await say('U1', { id: '3', type: 'sticker', packageId: '1', stickerId: '52002734' });
  await say('U1', { id: '4', type: 'location', title: '大橋駅', address: '福岡市' });
  const r = await rows("direction='in'");
  assert.deepEqual(r.map((x) => x.kind), ['text', 'image', 'sticker', 'other']);
  assert.equal(r[0].body, long);
  assert.equal(r[1].media_url, '/admin/chat-media/2');
  assert.deepEqual(calls.content, ['2']);
  assert.equal(store.get('chat/2').data, 'JPEGDATA');
  assert.ok(r.every((x) => x.direction === 'in' && x.read === 0 && x.source === 'chat'));
});

test('ボタンの回答は未読に数えず、メニューのタブ切替は保存しない', async () => {
  const { engine, rows } = setup();
  const pb = (postback, id) => engine.handleEvent({ type: 'postback', source: { userId: 'U1' }, replyToken: 'r', webhookEventId: id, postback });
  await pb({ data: 'r=store_ohashi' }, 'e1');
  await pb({ data: 'x', params: { newRichMenuAliasId: 'trial_stores', status: 'SUCCESS' } }, 'e2');
  const r = await rows("direction='in'");
  assert.equal(r.length, 1); assert.equal(r[0].kind, 'postback'); assert.equal(r[0].read, 1);
  const out = await rows("direction='out'");
  assert.ok(out.length >= 1 && out.every((x) => x.source === 'reply'));
});

test('シナリオ・一斉配信を送信分として保存し、失敗した送信は保存しない', async () => {
  const { engine, rows, line, admin, calls } = setup();
  await engine.handleEvent({ type: 'follow', source: { userId: 'U1' } });
  await engine.processDue();
  const sc = await rows("source='scenario'");
  assert.ok(sc.length >= 1 && sc.every((x) => x.direction === 'out' && x.user_id === 'U1'));
  await engine.upsertUser('U2', { display_name: 'B' });
  engine.db.count = 0;
  await runBroadcast(engine, await createBroadcast(engine.db, { target: 'all', count: 2, bubbles: [{ type: 'text', text: 'お知らせ' }], nonce: 'n'.repeat(20), confirm: true }, T));
  const bc = await rows("source='broadcast'");
  assert.deepEqual(bc.map((x) => x.user_id).sort(), ['U1', 'U2']);
  assert.equal(calls.multicast.length, 1);
  line.fail = true;
  const n = (await rows()).length;
  const res = await admin('/admin/user/U1', { op: 'reply', text: '届かない' });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /送信できませんでした/);
  assert.equal((await rows()).length, n);
});

test('トーク一覧は未読の多い順。開くと既読になり、返信できる', async () => {
  const { say, admin, rows, calls } = setup();
  await say('U1', { id: '1', type: 'text', text: '<script>alert(1)</script>' }, { timestamp: T + 5000 });
  await say('U2', { id: '2', type: 'text', text: '質問1' });
  await say('U2', { id: '3', type: 'text', text: '質問2' }, { timestamp: T + 1000 });
  let body = await (await admin('/admin/chat')).text();
  assert.match(body, /トーク <span class="unread">3</);
  assert.ok(body.indexOf('/admin/user/U2') < body.indexOf('/admin/user/U1'));
  assert.ok(body.includes('質問2') && !body.includes('<script>alert'));
  body = await (await admin('/admin/user/U2')).text();
  assert.match(body, /質問1[\s\S]*質問2/);
  assert.match(body, /月間メッセージ通数/);
  assert.match(body, /トーク <span class="unread">1</);
  const res = await admin('/admin/user/U2', { op: 'reply', text: '回答です', image: 'https://example.com/a.png' });
  assert.equal(res.status, 303);
  assert.equal(calls.push[0].m.length, 2);
  const out = await rows("direction='out' AND source='chat'");
  assert.deepEqual(out.map((x) => [x.kind, x.source]), [['text', 'chat'], ['image', 'chat']]);
  await admin('/admin/user/U2', { op: 'reply', text: '', image: 'http://example.com/a.png' });
  assert.equal(calls.push.length, 1);
});

test('古い履歴はページ送りで全件たどれる', async () => {
  const { engine, env, admin } = setup();
  await engine.upsertUser('U1', { display_name: 'A' });
  for (let i = 0; i < 120; i++) await env.DB.prepare("INSERT INTO messages (user_id,direction,kind,body,source,at,read) VALUES ('U1','in','text',?,'proline',?,1)").bind(`no${i}.`, T + Math.floor(i / 10)).run();
  const seen = []; let path = '/admin/user/U1', pages = 0;
  while (path) {
    const body = await (await admin(path)).text(); pages++;
    seen.push(...[...body.matchAll(/no(\d+)\./g)].map((m) => Number(m[1])));
    const m = body.match(/\?before=([\d.]+)#talk/);
    path = m && `/admin/user/U1?before=${m[1]}`;
  }
  assert.equal(pages, 3); assert.equal(seen.length, 120); assert.equal(new Set(seen).size, 120);
});

test('送信取消で本文と画像を消す', async () => {
  const { say, engine, rows, store, env } = setup();
  await say('U1', { id: '1', type: 'text', text: '間違えた' });
  await say('U1', { id: '2', type: 'image' });
  for (const messageId of ['1', '2']) await engine.handleEvent({ type: 'unsend', source: { userId: 'U1' }, unsend: { messageId } });
  assert.ok(!JSON.stringify(await rows()).includes('間違えた'));
  assert.ok((await rows()).every((x) => !x.media_url));
  assert.equal(store.size, 0);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE detail='間違えた'").first()).n, 0);
});

test('お客様の画像は管理画面だけ。他サイトからの送信操作は拒否', async () => {
  const { say, admin, env, calls } = setup();
  await say('U1', { id: '22', type: 'image' });
  const ok = await admin('/admin/chat-media/22');
  assert.equal(await ok.text(), 'JPEGDATA'); assert.equal(ok.headers.get('content-type'), 'image/jpeg');
  assert.equal((await worker.fetch(new Request('https://crm.example/admin/chat-media/22'), env, {})).status, 401);
  assert.equal((await worker.fetch(new Request('https://crm.example/media/chat%2F22'), env, {})).status, 400);
  assert.equal((await admin('/admin/user/U1', { op: 'reply', text: 'x' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await admin('/admin/user/U1', { op: 'reply', text: 'x' }, { origin: 'https://crm.example' })).status, 303);
  assert.equal(calls.push.length, 1);
});

test('一致しない発言には応答メッセージを返し、「#」で始まる発言には返さない', async () => {
  const { say, calls, rows } = setup();
  await say('U1', { id: '1', type: 'text', text: 'おはよう' });
  assert.equal(calls.reply.length, 1);
  assert.equal(calls.reply[0][0].text, 'メッセージありがとうございます😊\n確認してから順次返信いたします💬');
  await say('U1', { id: '2', type: 'text', text: '#知らない言葉' });
  await say('U1', { id: '3', type: 'text', text: '＃全角' });
  assert.equal(calls.reply.length, 1);
  await say('U1', { id: '4', type: 'text', text: '#問い合わせ' });
  assert.equal(calls.reply.length, 2); assert.match(calls.reply[1][0].text, /質問がある場合/);
  await say('U1', { id: '5', type: 'sticker', stickerId: '1' });
  assert.equal(calls.reply.length, 3);
  assert.equal((await rows("direction='in' AND read=0")).length, 5); // 自動返信しても未読のまま
});

test('新着通知: 通知先にだけ送り、未読の間は30分に1回、既読後はすぐ通知する', async () => {
  const { say, engine, calls, admin, rows } = setup();
  let now = T; engine.now = () => now;
  await engine.upsertUser('S1', { display_name: '店長' }); await engine.upsertUser('S2', { display_name: '別スタッフ' });
  let n = 0; const from = (u, text, o = { type: 'text', text }) => say(u, { id: String(++n), ...o });
  await from('U1', '通知先なし'); assert.equal(calls.push.length, 0);
  for (const s of ['S1', 'S2']) assert.match(await (await admin(`/admin/user/${s}`, { op: 'notify', on: '1' })).text(), /オンにしました/);
  await from('U1', 'あ'.repeat(80));
  assert.deepEqual(calls.push.map((p) => p.to), ['S1', 'S2']);
  assert.equal(calls.push[0].m[0].text, `チャットを受信しました\nテストさん：${'あ'.repeat(50)}\nhttps://crm.example/admin/user/U1`);
  now += 29 * 60e3; await from('U1', '連投'); assert.equal(calls.push.length, 2);
  await from('U2', null, { type: 'image' }); assert.equal(calls.push.length, 4); assert.match(calls.push[3].m[0].text, /\[画像\]/);
  now += 60e3; await from('U1', '30分後'); assert.equal(calls.push.length, 6);
  await admin('/admin/user/U1'); await from('U1', '既読の後'); assert.equal(calls.push.length, 8);
  await admin('/admin/user/U1'); await from('U1', '#問い合わせ'); await from('S1', '本人の発言');
  await engine.handleEvent({ type: 'postback', source: { userId: 'U1' }, replyToken: 'r', postback: { data: 'r=store_ohashi' } });
  assert.equal(calls.push.length, 8);
  assert.equal((await rows("direction='out' AND user_id IN ('S1','S2') AND body LIKE 'チャットを受信%'")).length, 0);
  await admin('/admin/user/S2', { op: 'notify', on: '0' }); await from('U1', '1人だけ'); assert.equal(calls.push.length, 9);
});

test('新着通知: 送れなくても自動返信は届き、次の新着でまた試す。再送イベントでは通知しない', async () => {
  const { say, engine, calls, line } = setup();
  await engine.upsertUser('S1', { notify: 1 });
  line.fail = true; await say('U1', { id: '1', type: 'text', text: 'a' });
  assert.equal(calls.reply.length, 1); assert.equal(calls.push.length, 0);
  line.fail = false; await say('U1', { id: '1', type: 'text', text: 'a' }); assert.equal(calls.push.length, 0);
  await say('U1', { id: '2', type: 'text', text: 'b' }); assert.equal(calls.push.length, 1);
});

test('テスト通知は、オンにした人にだけ送れる', async () => {
  const { engine, admin, calls } = setup();
  await engine.upsertUser('S1', { display_name: '店長' });
  await admin('/admin/user/S1', { op: 'notify_test' }); assert.equal(calls.push.length, 0);
  await admin('/admin/user/S1', { op: 'notify', on: '1' });
  assert.equal((await admin('/admin/user/S1', { op: 'notify_test' })).status, 303);
  assert.match(calls.push[0].m[0].text, /【テスト通知】[\s\S]*\/admin\/user\/S1/);
});
