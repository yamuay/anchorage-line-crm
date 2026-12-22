// 1人あての返信に、画像・動画を添付する（STEP-014）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeD1 } from './fakedb.js';
import { Engine } from '../src/engine.js';
import { handleAdmin } from '../src/admin.js';
import { sendScheduled } from '../src/extras.js';
import { json } from '../src/broadcast-page.js';

const T0 = Date.parse('2026-12-22T10:00:00+09:00');
const IMG = { type: 'image', url: 'https://crm.example/media/bc-1.jpg', preview: 'https://crm.example/media/bc-2.jpg' };
const VID = { type: 'video', url: 'https://crm.example/media/bc-3.mp4' };
function setup() {
  const s = { now: T0, calls: [] };
  const env = { DB: fakeD1(), ADMIN_PASSWORD: 'w', PUBLIC_URL: 'https://crm.example', __sleep: false };
  const line = { push: async (to, m) => { if (s.fail) throw new Error('LINE 400'); s.calls.push({ to, m }); } };
  env.DB.raw.exec("INSERT INTO users (user_id,display_name,blocked,followed_at) VALUES ('U1','A',0,1)");
  s.q = (x) => env.DB.raw.prepare(x).all();
  s.exec = (x) => env.DB.raw.exec(x);
  // README の、使えるようにする・止める SQL を、そのまま流す
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  s.media = (v) => s.exec(readme.match(new RegExp(`"(INSERT INTO flags [^"]*'${v}'\\) [^"]+)"`))[1]);
  s.media('on');
  s.engine = new Engine(env, line, () => s.now);
  s.reply = (media, extra = {}) => handleAdmin(new Request(`https://crm.example/admin/user/U1${(extra.op || 'reply') === 'reply' ? '/reply' : ''}`, { method: 'POST', headers: { authorization: `Basic ${btoa('a:w')}` },
    body: new URLSearchParams({ op: 'reply', text: '', media: typeof media === 'string' ? media : JSON.stringify(media), ...extra }) }), env, s.engine, line);
  return s;
}

test('本文・画像・動画を1回の送信で届け、トークに残す。表紙の無い動画は標準の表紙', async () => {
  const s = setup(), res = await s.reply([IMG, VID], { text: 'こんにちは' });
  assert.equal(res.headers.get('location'), '/admin/user/U1?sent=1');
  assert.deepEqual(s.calls, [{ to: 'U1', m: [
    { type: 'text', text: 'こんにちは' },
    { type: 'image', originalContentUrl: IMG.url, previewImageUrl: IMG.preview },
    { type: 'video', originalContentUrl: VID.url, previewImageUrl: 'https://crm.example/media/video-preview.jpg' },
  ] }]);
  assert.deepEqual(s.q("SELECT kind, media_url FROM messages WHERE source='chat' ORDER BY id").map((r) => [r.kind, r.media_url]), [['text', null], ['image', IMG.url], ['video', VID.url]]);
});

test('本文なしで添付だけでも送れる', async () => {
  const s = setup();
  assert.equal((await s.reply([VID])).status, 303);
  assert.deepEqual(s.calls[0].m.map((m) => m.type), ['video']);
});

test('空・多すぎる・壊れた・https でない添付は送らない', async () => {
  const s = setup();
  for (const [media, extra, re] of [
    ['', {}, /本文を入れるか/], ['[]', {}, /本文を入れるか/],
    [Array(5).fill(IMG), {}, /4つまで/], [Array(4).fill(IMG), { image: 'https://example.com/a.png' }, /4つまで/],
    ['{', {}, /正しくありません/], [[null], {}, /正しくありません/], [[{ type: 'text', text: 'x' }], {}, /正しくありません/],
    [[{ type: 'image', url: [IMG.url] }], {}, /正しくありません/], [[{ type: 'image', url: { toString: 1 } }], {}, /正しくありません/], [[{ ...IMG, preview: 0 }], {}, /正しくありません/], ['{"length":1}', {}, /正しくありません/],
    [[{ type: 'image', url: 'http://example.com/a.png' }], {}, /https/], [[{ type: 'video', url: '' }], {}, /https/],
  ]) {
    const res = await s.reply(media, { text: extra.image ? 'x' : '', ...extra });
    assert.equal(res.status, 200); assert.match((await res.text()).match(/class="flash">([^<]*)/)[1], re);
  }
  assert.equal(s.calls.length, 0);
  assert.equal(s.q('SELECT * FROM messages').length, 0);
});

test('送信に失敗したら、選んだ添付を画面に残す', async () => {
  const s = setup(); s.fail = true;
  const body = await (await s.reply([IMG], { text: 'x' })).text();
  assert.match(body, /送信できませんでした/);
  const cfg = body.match(/id="cfg">(.*?)<\/script>/)[1];
  assert.deepEqual(JSON.parse(cfg).media, [IMG]);
  assert.ok(!json({ x: '</script>' }).includes('<')); // 画面に埋め込む JSON は、タグを閉じられない
});

test('予約でも添付を保存し、時刻に1回だけ送る。添付の無い以前の予約も送れる', async () => {
  const s = setup();
  assert.equal((await s.reply([IMG, VID], { at: '2026-12-22T12:00' })).headers.get('location'), '/admin/user/U1?scheduled=1');
  s.exec(`INSERT INTO scheduled_messages (user_id,text,image,send_at,created_at) VALUES ('U1','前の形','https://example.com/a.png',${T0 + 7200e3 + 1},1)`);
  assert.match(await (await s.reply('', { op: 'none' })).text(), /予約中：2026-12-22 12:00 \[画像\] \[動画\]/);
  await sendScheduled(s.engine); assert.equal(s.calls.length, 0);
  s.now = T0 + 3 * 3600e3;
  await sendScheduled(s.engine); await sendScheduled(s.engine);
  assert.deepEqual(s.calls.map((c) => c.m.map((m) => m.type)), [['image', 'video'], ['text', 'image']]);
  assert.equal(s.calls[1].m[1].previewImageUrl, 'https://example.com/a.png');
  assert.deepEqual(s.q('SELECT status FROM scheduled_messages').map((r) => r.status), ['sent', 'sent']);
});

test('壊れた添付の予約があっても画面は開ける。時刻が来たら失敗にして、ほかの予約は送る', async () => {
  const s = setup();
  ['{', 'null', '{"a":1}', '[{"type":"image"}]'].forEach((m) => s.exec(`INSERT INTO scheduled_messages (user_id,text,media,send_at,created_at) VALUES ('U1','x','${m}',${T0},1)`));
  s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','ok',${T0 + 1},1)`);
  const res = await s.reply('', { op: 'none' }); assert.equal(res.status, 200); assert.match(await res.text(), /添付を読めません/);
  s.now = T0 + 60e3; await sendScheduled(s.engine);
  assert.deepEqual(s.calls.map((c) => c.m[0].text), ['ok']);
  assert.deepEqual(s.q('SELECT status FROM scheduled_messages ORDER BY id').map((r) => r.status), ['error', 'error', 'error', 'error', 'sent']);
});

test('名前を差し込んで5000文字を超える本文は送らない', async () => {
  const s = setup(); s.exec(`UPDATE users SET display_name='${'あ'.repeat(20)}'`);
  assert.match(await (await s.reply([IMG], { text: '[[name]]'.repeat(300) })).text(), /長すぎます/); assert.equal(s.calls.length, 0);
});

test('保存した予約の添付が、画像URLと合わせて4つを超えていたら送らない。長すぎる本文の予約も送らない', async () => {
  const s = setup(); s.exec(`UPDATE users SET display_name='${'あ'.repeat(20)}'`);
  s.exec(`INSERT INTO scheduled_messages (user_id,text,image,media,send_at,created_at) VALUES ('U1','x','https://example.com/a.png','${JSON.stringify(Array(4).fill(IMG))}',${T0},1)`);
  s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','${'[[name]]'.repeat(300)}',${T0},1)`);
  assert.match(await (await s.reply('', { op: 'none' })).text(), /添付を読めません/);
  await sendScheduled(s.engine);
  assert.equal(s.calls.length, 0); assert.deepEqual(s.q('SELECT status FROM scheduled_messages').map((r) => r.status), ['error', 'error']);
});

test('添付のある予約を取り消すと、送らない', async () => {
  const s = setup(); await s.reply([IMG], { at: '2026-12-22T12:00' });
  await s.reply('', { op: 'unschedule', id: '1' }); s.now = T0 + 3 * 3600e3; await sendScheduled(s.engine);
  assert.equal(s.calls.length, 0); assert.equal(s.q('SELECT status FROM scheduled_messages')[0].status, 'cancelled');
});

test('README の SQL で添付を止めると、新しい添付だけを止める。予約ずみの添付は時刻に送り、本文だけの返信と予約は使える', async () => {
  const s = setup(), at = '2026-12-22T12:00'; await s.reply([IMG], { text: '前に予約', at });
  s.media('off');
  for (const extra of [{}, { at }]) { const body = await (await s.reply([IMG], { text: 'x', ...extra })).text(); assert.match(body, /class="flash">画像・動画の添付は、いま止めています。何も送っていません/); assert.match(body, /"media":\[\]/); assert.match(body, /<div hidden><p><label>画像・動画を添付/); }
  assert.equal(s.calls.length, 0); assert.equal(s.q('SELECT * FROM scheduled_messages').length, 1);
  assert.equal((await s.reply('', { text: 'a' })).status, 303); assert.equal((await s.reply('', { text: 'b', at })).status, 303);
  s.now = T0 + 3 * 3600e3; await sendScheduled(s.engine);
  assert.deepEqual(s.calls.map((c) => c.m.map((m) => m.type)), [['text'], ['text', 'image'], ['text']]);
});

test('反映の直後（入り切りの行が無い）や、migration の前は、添付は止まり、本文の返信と予約は使える', async () => {
  const at = '2026-12-22T12:00';
  for (const sql of ['DELETE FROM flags', 'DROP TABLE flags; ALTER TABLE scheduled_messages DROP COLUMN media']) {
    const s = setup(); s.exec(sql);
    assert.match(await (await s.reply([IMG], { at })).text(), /いま止めています/); assert.equal(s.calls.length, 0);
    assert.equal((await s.reply('', { text: 'a' })).status, 303); assert.equal((await s.reply('', { text: 'b', at })).status, 303);
    s.now = T0 + 3 * 3600e3; await sendScheduled(s.engine); assert.deepEqual(s.calls.map((c) => c.m[0].text), ['a', 'b']);
  }
  const sql = readFileSync(new URL('../README.md', import.meta.url), 'utf8').match(/"(SELECT name FROM pragma_table_info[^"]+)"/)[1];
  assert.deepEqual(setup().q(sql).map((r) => r.name), ['media', 'flags']);
});

test('古い履歴を見ながらの操作は、その位置のまま。変な値は行き先に入れない', async () => {
  const s = setup(), get = async (q) => (await handleAdmin(new Request(`https://crm.example/admin/user/U1${q}`, { headers: { authorization: `Basic ${btoa('a:w')}` } }), s.engine.env, s.engine, s.engine.line)).text();
  assert.match(await get('?before=5.1'), /action="\/admin\/user\/U1\?before=5\.1"><input type="hidden" name="op" value="note"/);
  assert.match(await get('?before=5.1'), /id="reply" autocomplete="off" action="\/admin\/user\/U1\/reply\?before=5\.1"/);
  assert.match(await get('?before=%22x'), /action="\/admin\/user\/U1"><input type="hidden" name="op" value="note"/);
});

test('返信の画面は、前の版に無い行き先（/reply）に送る。送れなかったあとの画面でも、ほかの操作とリンクは友だちの画面に向く', async () => {
  const s = setup(); s.exec("UPDATE users SET blocked=1");
  const blocked = await (await s.reply('', { text: 'x' })).text(); s.exec("UPDATE users SET blocked=0, notify=1");
  const body = await (await s.reply('', { image: 'x' })).text();
  assert.match(body, /id="reply" autocomplete="off" action="\/admin\/user\/U1\/reply"/);
  for (const b of [blocked, body]) { const page = b.slice(b.indexOf('id="talk"') - 3000); assert.ok(!/<form method="post"(?![^>]*action=)/.test(page)); assert.ok(!page.includes('href="?')); assert.ok(!page.includes('/admin/user/$')); }
  assert.match(body, /action="\/admin\/user\/U1" style="display:inline"><input type="hidden" name="op" value="notify_test"/);
});

test('/reply は返信だけを受け付ける。開いたときやほかの操作は、友だちの画面へ移すだけ', async () => {
  const s = setup(), go = (init) => handleAdmin(new Request('https://crm.example/admin/user/U1/reply', { headers: { authorization: `Basic ${btoa('a:w')}` }, ...init }), s.engine.env, s.engine, s.engine.line);
  await s.reply([IMG], { at: '2026-12-22T12:00' });
  for (const init of [{}, { method: 'POST', body: new URLSearchParams({ op: 'unschedule', id: '1' }) }]) {
    const res = await go(init); assert.equal(res.status, 303); assert.equal(res.headers.get('location'), '/admin/user/U1');
  }
  assert.equal(s.q('SELECT status FROM scheduled_messages')[0].status, 'waiting');
});
