// 1人あての返信に、画像・動画を添付する（STEP-012）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeD1 } from './fakedb.js';
import worker from '../src/index.js';
import { Engine } from '../src/engine.js';
import { handleAdmin } from '../src/admin.js';
import { waiting } from '../src/extras.js';
import { Line } from '../src/line.js';
import { REPLY_CRON, runReplies } from '../src/reply.js';

// 本番では1回の処理ごとに Engine を作り直すので、問い合わせの数も数え直す
const sendScheduled = async (engine) => { engine.db.count = 0; engine.line.calls = 0; await runReplies(engine); };
const T0 = Date.parse('2026-12-22T10:00:00+09:00');
const IMG = { type: 'image', url: 'https://crm.example/media/bc-1.jpg', preview: 'https://crm.example/media/bc-2.jpg' };
const VID = { type: 'video', url: 'https://crm.example/media/bc-3.mp4' };
function setup() {
  const s = { now: T0, calls: [] };
  const env = s.env = { DB: fakeD1(), ADMIN_PASSWORD: 'w', PUBLIC_URL: 'https://crm.example', __sleep: false };
  // LINE と同じく、受け付けた再送キーがもう一度来たら 409 を返す
  const keys = new Set();
  const line = { calls: 0, push: async (to, m, key) => { if (++line.calls > 50) throw new Error('Too many subrequests'); if (s.fail) throw Object.assign(new Error('LINE 400: 秘密の中身'), { status: s.fail }); if (keys.has(key)) throw Object.assign(new Error('LINE 409'), { status: 409 }); if (key) keys.add(key); s.calls.push({ to, m }); if (s.lost) throw new Error('応答が届かない'); } };
  env.DB.raw.exec("INSERT INTO users (user_id,display_name,blocked,followed_at) VALUES ('U1','A',0,1)");
  s.q = (x) => env.DB.raw.prepare(x).all();
  s.exec = (x) => env.DB.raw.exec(x);
  s.line = line;
  s.engine = new Engine(env, line, () => s.now);
  s.reply = (media, extra = {}) => handleAdmin(new Request('https://crm.example/admin/user/U1', { method: 'POST', headers: { authorization: `Basic ${btoa('a:w')}` },
    body: new URLSearchParams({ op: 'reply', text: '', nonce: crypto.randomUUID(), media: typeof media === 'string' ? media : JSON.stringify(media), ...extra }) }), env, s.engine, line);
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
    [[{ type: 'image', url: 'http://example.com/a.png' }], {}, /https/], [[{ type: 'video', url: '' }], {}, /https/],
  ]) {
    const res = await s.reply(media, { text: extra.image ? 'x' : '', ...extra });
    assert.equal(res.status, 200); assert.match((await res.text()).match(/class="flash">([^<]*)/)[1], re);
  }
  assert.equal(s.calls.length, 0);
  assert.equal(s.q('SELECT * FROM messages').length, 0);
});

test('送信に失敗したら、選んだ添付を画面に残す', async () => {
  const s = setup(); s.fail = 400;
  const body = await (await s.reply([{ ...IMG, preview: 'https://crm.example/</script>' }], { text: 'x' })).text();
  assert.match(body, /送信できませんでした/); assert.ok(!body.includes('秘密の中身') && !JSON.stringify(s.q('SELECT * FROM events')).includes('秘密の中身'));
  const cfg = body.match(/id="cfg">(.*?)<\/script>/)[1];
  assert.equal(JSON.parse(cfg).media[0].url, IMG.url);
  assert.ok(!body.includes('crm.example/</script>'));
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

const N = { nonce: 'n'.repeat(36) };
test('同じ操作が2回届いても、LINEには1回、記録も1回。内容を変えたら別に送る', async () => {
  const s = setup();
  const r = await Promise.all([s.reply([IMG], { text: 'a', ...N }), s.reply([IMG], { text: 'a', ...N })]);
  assert.deepEqual(r.map((x) => x.status), [303, 303]);
  assert.equal(s.calls.length, 1);
  assert.equal(s.q('SELECT * FROM messages').length, 2);
  await s.reply([IMG], { text: 'b', ...N }); assert.equal(s.calls.length, 2);
  await s.reply([IMG], { text: 'a', nonce: 'm'.repeat(36) }); assert.equal(s.calls.length, 3);
});

test('LINEの応答が途切れたら「確認中」と出し、送り直しても二重に届かない。内容は最初に送ったものを記録する', async () => {
  const s = setup(); s.lost = true;
  const opt = { text: '[[name]]へ', ...N };
  assert.equal((await s.reply([VID], opt)).headers.get('location'), '/admin/user/U1?sent=1');
  assert.equal(s.calls.length, 1); assert.equal(s.q('SELECT * FROM messages').length, 2); // 2回目の 409 で、届いたと分かる
  const t = setup(); t.lost = true; const push = t.line.push; let n = 0;
  t.line.push = async (...a) => { if (n++) throw new Error('時間切れ'); return push(...a); }; // 送り直しも途切れた
  assert.equal((await t.reply([VID], opt)).headers.get('location'), '/admin/user/U1?pending=1');
  assert.equal((await t.reply([VID], opt)).headers.get('location'), '/admin/user/U1?pending=1');
  assert.equal(n, 2); assert.equal(t.q('SELECT * FROM messages').length, 0);
  t.exec("UPDATE users SET display_name='B'"); t.line.push = push; t.now += 16 * 60e3; await sendScheduled(t.engine);
  assert.equal(t.calls.length, 1); assert.equal(t.q('SELECT status FROM scheduled_messages')[0].status, 'sent');
  assert.deepEqual(t.q('SELECT body FROM messages ORDER BY id').map((r) => r.body), ['Aさんへ', null]);
  assert.equal((await t.reply([VID], opt)).headers.get('location'), '/admin/user/U1?sent=1'); assert.equal(t.calls.length, 1);
  t.now += 48 * 3600e3; await t.reply([VID], opt); assert.equal(t.calls.length, 1); // LINEがキーを忘れたあとでも送らない
});

test('記録に失敗しても、送れたものを失敗と見せない', async () => {
  const s = setup(); s.engine.log = async () => { throw new Error('D1'); };
  assert.equal((await s.reply([IMG])).status, 303); assert.equal(s.calls.length, 1);
  assert.equal((await s.reply([IMG], { at: '2026-12-22T12:00' })).status, 303);
});

test('予約も同じ操作なら1つ。取り消したあとに同じ操作が来たら、予約できたと見せない', async () => {
  const s = setup(), at = '2026-12-22T12:00';
  await s.reply([IMG], { at, ...N }); await s.reply([IMG], { at, ...N });
  assert.equal(s.q('SELECT * FROM scheduled_messages').length, 1);
  await s.reply('', { op: 'unschedule', id: '1' });
  const body = await (await s.reply([IMG], { at, ...N })).text();
  assert.match(body, /取り消してあります/); assert.ok(!body.includes(N.nonce));
});

test('予約は、時刻を過ぎてから同じ操作が来ても、受け付け済みの結果を返す', async () => {
  const s = setup(), at = '2026-12-22T12:00';
  await s.reply([IMG], { at, ...N }); s.now = T0 + 3 * 3600e3;
  assert.equal((await s.reply([IMG], { at, ...N })).headers.get('location'), '/admin/user/U1?scheduled=1');
  await sendScheduled(s.engine);
  assert.equal((await s.reply([IMG], { at, ...N })).headers.get('location'), '/admin/user/U1?sent=1');
  assert.equal(s.calls.length, 1); assert.equal(s.q('SELECT * FROM scheduled_messages').length, 1);
});

test('送ったあとの記録に失敗した予約は、15分後に確かめ直し、1回だけ記録する', async () => {
  const s = setup(), status = () => s.q('SELECT status FROM scheduled_messages').map((r) => r.status);
  await s.reply([IMG], { at: '2026-12-22T12:00' }); s.now = T0 + 2 * 3600e3;
  const db = s.env.DB, batch = db.batch; db.batch = async () => { throw new Error('D1'); };
  await sendScheduled(s.engine); db.batch = batch;
  assert.equal(s.calls.length, 1); assert.deepEqual(status(), ['sending']);
  s.now += 5 * 60e3; await sendScheduled(s.engine); assert.deepEqual(status(), ['sending']);
  s.now += 15 * 60e3; await Promise.all([sendScheduled(s.engine), sendScheduled(s.engine)]);
  assert.equal(s.calls.length, 1); assert.deepEqual(status(), ['sent']); assert.equal(s.q('SELECT * FROM messages').length, 1);
});

test('長く待った予約が送る直前に止まっても届ける。期限は最初に送ろうとした時刻から数える', async () => {
  const s = setup(); s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','遅れた',${T0 - 40 * 3600e3},1)`);
  s.fail = 500; await sendScheduled(s.engine); assert.equal(s.calls.length, 0);
  s.now += 16 * 60e3; s.fail = 429; await sendScheduled(s.engine); // 前の回が不明なので、混雑では失敗と決めない
  assert.equal(s.q('SELECT status FROM scheduled_messages')[0].status, 'sending');
  s.now += 16 * 60e3; s.fail = 0; await sendScheduled(s.engine);
  assert.equal(s.calls.length, 1); assert.equal(s.q('SELECT status FROM scheduled_messages')[0].status, 'sent');
});

test('結果が分からないまま1日近くたったもの・以前の版で止まったものは、送らずに「届いたか不明」にする', async () => {
  const s = setup();
  s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,status,created_at) VALUES ('U1','以前の版',${T0 - 3600e3},'sending',1)`);
  s.fail = 500; await s.reply('', { text: 'x' }); s.now += 24 * 3600e3; s.fail = 0; await sendScheduled(s.engine);
  assert.equal(s.calls.length, 0);
  assert.deepEqual(s.q('SELECT status FROM scheduled_messages').map((r) => r.status), ['unknown', 'unknown']);
  assert.match(await (await s.reply('', { op: 'none' })).text(), /届いたか不明/);
});

test('古い処理があとから終わっても、新しい処理の結果を書きかえず、記録も増やさない', async () => {
  const s = setup(); await s.reply([IMG], { at: '2026-12-22T12:00' }); s.now = T0 + 2 * 3600e3;
  const push = s.line.push; let go; const gate = new Promise((r) => { go = r; });
  s.line.push = async (...a) => { await push(...a); await gate; };
  const slow = sendScheduled(s.engine); await new Promise((r) => setTimeout(r, 20));
  s.line.push = push; s.now += 16 * 60e3; await sendScheduled(s.engine);
  go(); await slow;
  assert.equal(s.calls.length, 1); assert.equal(s.q('SELECT * FROM messages').length, 1); assert.equal(s.q('SELECT status FROM scheduled_messages')[0].status, 'sent');
});

test('予約するときに、差し込んだあとの長さを確かめる。クーポンはまだ発行しない', async () => {
  const s = setup(), at = '2026-12-22T12:00'; s.exec(`UPDATE users SET display_name='${'あ'.repeat(20)}'`);
  assert.match(await (await s.reply('', { text: '[[name]]'.repeat(300), at })).text(), /長すぎます/);
  assert.equal((await s.reply('', { text: '[[coupon:trial]]', at })).status, 303);
  assert.equal(s.q('SELECT * FROM coupons').length, 0); assert.equal(s.q('SELECT * FROM scheduled_messages').length, 1);
  s.now = T0 + 3 * 3600e3; await sendScheduled(s.engine);
  assert.match(s.calls[0].m[0].text, /^https:\/\/crm\.example\/c\/\w{16}$/); assert.equal(s.q('SELECT * FROM coupons').length, 1);
});

test('確かめ直しの間に届いたお客様のメッセージは、未返信に残る', async () => {
  const s = setup(), db = s.env.DB, batch = db.batch; db.batch = async () => { throw new Error('D1'); };
  await s.reply('', { text: 'a' }); db.batch = batch;
  s.exec(`INSERT INTO messages (user_id,direction,kind,body,source,at) VALUES ('U1','in','text','追加の質問','chat',${T0 + 5 * 60e3})`);
  s.now += 16 * 60e3; await sendScheduled(s.engine);
  assert.equal(s.q("SELECT at FROM messages WHERE direction='out'")[0].at, T0);
  assert.equal((await waiting(s.env.DB, s.now)).length, 1);
});

test('受け付けたあとの失敗は「送信できませんでした」と言わず、画面に状態を出し、あとで1回だけ届ける', async () => {
  const s = setup(), render = s.engine.render.bind(s.engine); let n = 0;
  s.engine.render = async (...a) => { if (++n === 2) throw new Error('D1'); return render(...a); }; // 受け付けたあとの組み立てで失敗
  assert.equal((await s.reply([IMG], N)).headers.get('location'), '/admin/user/U1?pending=1');
  assert.equal(s.calls.length, 0);
  assert.match(await (await s.reply('', { op: 'none' })).text(), /送信中（結果を確認しています）/);
  s.now += 16 * 60e3; await sendScheduled(s.engine); assert.equal(s.calls.length, 1);
  // 書き込めたか分からないときは、同じ印を残す
  const t = setup(), db = t.env.DB, prepare = db.prepare; let hit = false;
  db.prepare = (q) => { const st = prepare(q); if (!hit && q.startsWith('INSERT INTO scheduled_messages')) return { bind: (...a) => ({ run: async () => { hit = true; await st.bind(...a).run(); throw new Error('D1'); } }) }; return st; };
  const body = await (await t.reply([IMG], N)).text();
  assert.match(body, /受け付けたか確認できませんでした/); assert.ok(!body.includes('送信できませんでした')); assert.match(body, new RegExp(`value="${N.nonce}"`)); assert.match(body, /送信待ち/);
  assert.equal((await t.reply([IMG], N)).headers.get('location'), '/admin/user/U1?sent=1'); assert.equal(t.calls.length, 1);
});

test('結果が分からないあとに断られても、失敗と決めずに確かめ続ける', async () => {
  const s = setup(), push = s.line.push; let n = 0;
  s.line.push = async (...a) => { if (!n++) { await push(...a); throw new Error('時間切れ'); } throw Object.assign(new Error('x'), { status: 400 }); };
  assert.equal((await s.reply([IMG])).headers.get('location'), '/admin/user/U1?pending=1');
  s.line.push = push; s.now += 16 * 60e3; await sendScheduled(s.engine);
  assert.equal(s.calls.length, 1); assert.equal(s.q('SELECT * FROM messages').length, 1);
});

test('失敗し続ける行があっても、あとの予約は送る。準備の失敗が1日続いたらやめる', async () => {
  const s = setup(), render = s.engine.render.bind(s.engine);
  s.exec("INSERT INTO users (user_id,display_name,blocked,followed_at) VALUES ('U2','B',0,1)");
  for (let i = 0; i < 5; i++) s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U2','x',${T0 - 9 + i},1)`);
  s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','ok',${T0},1)`);
  s.engine.render = async (u, l) => { if (u.user_id === 'U2') throw new Error('D1'); return render(u, l); };
  s.now = T0 + 1; await sendScheduled(s.engine); s.now += 5 * 60e3; await sendScheduled(s.engine);
  assert.deepEqual(s.calls.map((c) => c.m[0].text), ['ok']);
  s.now += 24 * 3600e3; await sendScheduled(s.engine);
  assert.equal(s.q("SELECT * FROM scheduled_messages WHERE status='error'").length, 5); assert.equal(s.calls.length, 1);
});

test('送る前に止まって、あとで初めて送れたら、送れた時刻で記録する', async () => {
  const s = setup(), render = s.engine.render; await s.reply('', { text: 'a', at: '2026-12-22T12:00' }); s.now = T0 + 2 * 3600e3;
  s.engine.render = async () => { throw new Error('D1'); }; await sendScheduled(s.engine); s.engine.render = render;
  s.exec(`INSERT INTO messages (user_id,direction,kind,body,source,at) VALUES ('U1','in','text','質問','chat',${s.now + 5 * 60e3})`);
  s.now += 16 * 60e3; await sendScheduled(s.engine);
  assert.equal(s.q("SELECT at FROM messages WHERE direction='out'")[0].at, s.now);
  assert.equal((await waiting(s.env.DB, s.now)).length, 0);
});

test('書き込めない行が先に並んでいても、あとの予約を同じ回で送る', async () => {
  const s = setup(); s.exec("INSERT INTO users (user_id,display_name,blocked,followed_at) VALUES ('U2','B',0,1)");
  s.exec("CREATE TRIGGER t BEFORE UPDATE ON scheduled_messages WHEN OLD.user_id='U2' BEGIN SELECT RAISE(ABORT,'x'); END");
  for (let i = 0; i < 6; i++) s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U2','x',${T0 - 9 + i},1)`);
  s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','ok',${T0},1)`);
  await sendScheduled(s.engine); assert.deepEqual(s.calls.map((c) => c.m[0].text), ['ok']);
});

test('予約がたまっていても、問い合わせの数は確かめ直しの分を残す', async () => {
  for (const text of ['a', '[[coupon:trial]][[coupon:join]]']) {
    const s = setup(); for (let i = 0; i < 9; i++) { s.exec(`INSERT INTO users (user_id,display_name,blocked,followed_at) VALUES ('V${i}','B',0,1)`); s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('V${i}','${text}',${T0},1)`); }
    await sendScheduled(s.engine); assert.ok(s.engine.db.count <= 32, String(s.engine.db.count)); assert.ok(s.calls.length >= 2);
    for (let i = 0; i < 5; i++) await sendScheduled(s.engine);
    assert.equal(s.calls.length, 9);
  }
});

test('受け付ける前の確認では、名前にクーポンの記号があっても発行しない', async () => {
  const s = setup(); s.exec("UPDATE users SET display_name='[[coupon:trial]]'");
  assert.match(await (await s.reply('', { text: '[[name]]', at: '2026-12-01T12:00' })).text(), /今より後/);
  assert.equal(s.q('SELECT * FROM coupons').length, 0);
});

test('まだ終わっていない予約は、失敗がたくさんあっても画面から取り消せる', async () => {
  const s = setup(); s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','古い予約',${T0 + 9e6},1)`);
  for (let i = 0; i < 12; i++) s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,status,created_at) VALUES ('U1','失敗${i}。',1,'error',1)`);
  const body = await (await s.reply('', { op: 'none' })).text();
  assert.match(body, /古い予約/); assert.equal(body.match(/送信失敗：/g).length, 10); assert.match(body, /失敗11。/);
});

test('README の戻す手順の SQL で、新しい受け付けと送り始めだけを止められる。前の版は止めない', async () => {
  const s = setup(), sql = [...readFileSync(new URL('../README.md', import.meta.url), 'utf8').matchAll(/"(CREATE TRIGGER stop_\w+[^"]+)"/g)].map((m) => m[1]);
  assert.equal(sql.length, 2);
  await s.reply('', { text: '予約', at: '2026-12-22T12:00' }); s.fail = 500; await s.reply('', { text: '途中' }); s.fail = 0;
  sql.forEach(s.exec);
  assert.equal((await s.reply([IMG])).status, 200); assert.equal(s.q('SELECT * FROM scheduled_messages').length, 2);
  s.now = T0 + 3 * 3600e3; await sendScheduled(s.engine);
  assert.deepEqual(s.q('SELECT status FROM scheduled_messages ORDER BY id').map((r) => r.status), ['waiting', 'sent']);
  assert.deepEqual(s.calls.map((c) => c.m[0].text), ['途中']);
  s.exec("INSERT INTO scheduled_messages (user_id,text,image,send_at,by_name,created_at) VALUES ('U1','前の版','',1,'',1)");
  s.exec("UPDATE scheduled_messages SET status='sending' WHERE status='waiting'"); // 前の版の送り始め
});

test('画面に出し直して添付の書き方が変わっても、同じ操作なら1回だけ届く', async () => {
  const s = setup(), db = s.env.DB, prepare = db.prepare; let hit = false;
  db.prepare = (q) => { const st = prepare(q); if (!hit && q.startsWith('INSERT INTO scheduled_messages')) return { bind: (...a) => ({ run: async () => { hit = true; await st.bind(...a).run(); throw new Error('D1'); } }) }; return st; };
  const body = await (await s.reply([{ url: 'https://CRM.example/media/a.jpg', type: 'image' }], N)).text();
  const again = JSON.stringify(JSON.parse(body.match(/id="cfg">(.*?)<\/script>/)[1]).media);
  assert.ok(again.includes('https://crm.example/media/a.jpg'));
  await s.reply(again, N); await sendScheduled(s.engine);
  assert.equal(s.calls.length, 1); assert.equal(s.q('SELECT * FROM scheduled_messages').length, 1);
});

test('送る直前の名前とブロックの状態を使う', async () => {
  const s = setup(); s.exec("INSERT INTO users (user_id,display_name,blocked,followed_at) VALUES ('U2','B',0,1),('U3','C',0,1)");
  ['U1', 'U2', 'U3'].forEach((u, i) => s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('${u}','[[name]]',${T0 - 9 + i},1)`));
  const push = s.line.push; s.line.push = async (...a) => { await push(...a); s.exec("UPDATE users SET display_name='新' WHERE user_id='U2'; UPDATE users SET blocked=1 WHERE user_id='U3'"); };
  await sendScheduled(s.engine);
  assert.deepEqual(s.calls.map((c) => c.m[0].text), ['Aさん', '新さん']);
  assert.deepEqual(s.q('SELECT status FROM scheduled_messages ORDER BY id').map((r) => r.status), ['sent', 'sent', 'error']);
});

test('LINEの返事を待つ間に届いたメッセージは、未返信に残る', async () => {
  const s = setup(), push = s.line.push; s.line.push = async (...a) => { await push(...a); s.now += 9000; };
  await s.reply('', { text: 'a' }); assert.equal(s.q('SELECT at FROM messages')[0].at, T0);
});

const stuck = (s, n, user = 'U2') => { for (let i = 0; i < n; i++) s.exec(`INSERT INTO scheduled_messages (user_id,text,payload,claim,first_at,pushed_at,claimed_at,retry_key,send_at,status,created_at) VALUES ('${user}','x','[{"type":"text","text":"${user}"}]','c',${T0 - 36e5},${T0 - 36e5},${T0 - 36e5},'${user}${i}',1,'sending',1)`); };
test('確かめ直しは、予約がたくさんあっても毎回進む。上限の50回は超えない', async () => {
  for (const text of ['ok', '[[coupon:trial]][[coupon:join]]']) {
    const s = setup(); stuck(s, 30);
    for (let i = 0; i < 60; i++) { s.exec(`INSERT INTO users (user_id,display_name,blocked,followed_at) VALUES ('V${i}','B',0,1)`); s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('V${i}','${text}',${T0},1)`); }
    await sendScheduled(s.engine);
    assert.ok(s.engine.db.count < 50, String(s.engine.db.count));
    assert.ok(s.calls.filter((c) => c.to === 'U2').length >= 1); assert.ok(s.calls.filter((c) => c.to !== 'U2').length >= 3);
  }
});

test('LINEへの呼び出しは、送り直しが続いても1回の処理で50回まで。残りの行は手をつけず次の回に送る', async () => {
  const s = setup(); stuck(s, 20, 'U1'); s.fail = 500;
  for (let i = 0; i < 9; i++) s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','予約${i}',${T0},1)`);
  await sendScheduled(s.engine);
  assert.ok(s.line.calls > 40 && s.line.calls <= 50, String(s.line.calls)); assert.ok(s.engine.db.count < 50);
  // 始めた行は必ず2回試している（途中で枠が切れた行は無い）
  assert.equal(s.q(`SELECT * FROM scheduled_messages WHERE claimed_at=${T0}`).length * 2, s.line.calls);
  s.fail = 0; await sendScheduled(s.engine);
  assert.equal(s.calls.length, 29 - s.q(`SELECT * FROM scheduled_messages WHERE claimed_at=${T0} AND status='sending'`).length);
});

test('予約を読めなくても、途中で止まった返信は確かめ直す。失敗は伝える', async () => {
  const s = setup(), db = s.env.DB, prepare = db.prepare; stuck(s, 1, 'U1');
  db.prepare = (q) => { if (q.includes("status='waiting' AND send_at")) throw new Error('秘密の中身'); return prepare(q); };
  await assert.rejects(sendScheduled(s.engine), (e) => /読めない 予約/.test(e.message) && !e.message.includes('秘密'));
  assert.equal(s.calls.length, 1);
});

test('送り直しが行を取る直前に、前の処理が内容を保存していたら、その内容と時刻をそのまま使う', async () => {
  const s = setup(), db = s.env.DB, prepare = db.prepare;
  s.exec(`INSERT INTO scheduled_messages (user_id,text,claim,first_at,claimed_at,retry_key,send_at,status,created_at) VALUES ('U1','[[name]]','c',${T0 - 36e5},${T0 - 36e5},'k',1,'sending',1)`);
  let hit = 0;
  db.prepare = (q) => { if (!hit && q.startsWith("UPDATE scheduled_messages SET status='sending'")) { hit++; s.exec(`UPDATE scheduled_messages SET payload='[{"type":"text","text":"先に送った内容"}]', pushed_at=${T0 - 5000}`); } return prepare(q); };
  const push = s.line.push; s.line.push = async (...a) => { await push(...a); throw Object.assign(new Error('x'), { status: 409 }); };
  await sendScheduled(s.engine);
  assert.equal(hit, 1); assert.deepEqual(s.calls.map((c) => c.m[0].text), ['先に送った内容']);
  assert.deepEqual(s.q('SELECT body, at FROM messages').map((r) => [r.body, r.at]), [['先に送った内容', T0 - 5000]]);
  assert.equal(s.q('SELECT status FROM scheduled_messages')[0].status, 'sent');
});

test('送る準備をやめる直前に、前の処理が内容を保存していたら、失敗と決めない', async () => {
  const s = setup(), db = s.env.DB, prepare = db.prepare, old = T0 - 24 * 3600e3;
  s.exec(`INSERT INTO scheduled_messages (user_id,text,claim,first_at,claimed_at,retry_key,send_at,status,created_at) VALUES ('U1','x','c',${old},${old},'k',1,'sending',1)`);
  db.prepare = (q) => { if (q.startsWith('UPDATE scheduled_messages SET status=?')) s.exec(`UPDATE scheduled_messages SET payload='[]', pushed_at=${T0}`); return prepare(q); };
  await sendScheduled(s.engine); assert.equal(s.q('SELECT status FROM scheduled_messages')[0].status, 'sending');
});

test('送信を止めている間（SEND_STOP）は、どこからも送らず、予約やステップの位置も変えない', async () => {
  const s = setup(), sent = [], l = new Line('t', async (u, o) => { sent.push([u, o.method]); return new Response('{}'); }, true);
  await assert.rejects(l.push('U1', [{ type: 'text', text: 'x' }]), { status: 403 }); await assert.rejects(l.reply('r', [])); await assert.rejects(l.multicast(['U1'], [{}])); assert.deepEqual(sent, []);
  await l.quota(); assert.ok(sent.every(([, m]) => m === 'GET'));
  stuck(s, 1, 'U1'); s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','予約',1,1)`); s.exec(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('U1','1',0,1,'active',1)`);
  const all = () => JSON.stringify([s.q('SELECT * FROM scheduled_messages'), s.q('SELECT * FROM enrollments')]), was = all(), fetched = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('送ってはいけない'); };
  try { for (const cron of ['*/5 * * * *', REPLY_CRON]) { const w = []; await worker.scheduled({ cron }, { ...s.env, SEND_STOP: '1' }, { waitUntil: (p) => w.push(p) }); await Promise.all(w); } } finally { globalThis.fetch = fetched; }
  s.line.stopped = true; assert.equal(await s.engine.processDue(), 0);
  assert.match(await (await s.reply([IMG])).text(), /送信を止めています/);
  assert.equal(all(), was); assert.equal(s.calls.length, 0);
});

test('手順書の SQL で、確認中の返信を、内容と再送キーを残したまま止められる。そのあとは送られない', async () => {
  for (const f of ['../README.md', '../docs/webhook-failover.md']) {
    const s = setup(), sql = readFileSync(new URL(f, import.meta.url), 'utf8').match(/"(UPDATE scheduled_messages SET status='unknown'[^"]+)"/)[1];
    stuck(s, 1, 'U1'); s.exec(sql); await sendScheduled(s.engine);
    const [r] = s.q('SELECT * FROM scheduled_messages'); assert.equal(s.calls.length, 0);
    assert.deepEqual([r.status, r.retry_key, !!r.payload], ['unknown', 'U10', true]);
    assert.match(await (await s.reply('', { op: 'none' })).text(), /手で止めました/);
  }
});

test('書き込めない「送信中」の行がたくさんあっても、ほかの行を確かめ直し、予約も送る', async () => {
  const s = setup(); s.exec("INSERT INTO users (user_id,display_name,blocked,followed_at) VALUES ('U2','B',0,1)");
  stuck(s, 40); stuck(s, 1, 'U1');
  s.exec("CREATE TRIGGER t BEFORE UPDATE ON scheduled_messages WHEN OLD.user_id='U2' BEGIN SELECT RAISE(ABORT,'x'); END");
  s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','ok',${T0},1)`);
  await sendScheduled(s.engine); assert.equal(s.calls.filter((c) => c.m[0].text === 'ok').length, 1);
  for (let i = 0; i < 200 && s.calls.length < 2; i++) await sendScheduled(s.engine);
  assert.equal(s.calls.length, 2);
});

test('定期実行：返信と、ステップ・一斉配信は別の回で動く。wrangler.toml と同じ時刻の文字を使う', async () => {
  const crons = JSON.parse(readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8').match(/^crons = (.*)$/m)[1]);
  assert.equal(crons.length, 2); assert.equal(crons[1], REPLY_CRON);
  const ran = async (cron) => { const s = setup(), seen = new Set(), prepare = s.env.DB.prepare; s.env.DB.prepare = (q) => { for (const t of ['scheduled_messages', 'enrollments', 'broadcasts', 'login_failures']) if (q.includes(t)) seen.add(t); return prepare(q); }; const w = []; await worker.scheduled({ cron }, s.env, { waitUntil: (p) => w.push(p) }); await Promise.all(w); return [...seen].sort(); };
  assert.deepEqual(await ran(crons[0]), ['broadcasts', 'enrollments', 'login_failures']);
  assert.deepEqual(await ran(crons[1]), ['scheduled_messages']);
});

test('失敗の記録が書けなくても、失敗と決める', async () => {
  const s = setup(); s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','x',${T0},1)`);
  s.engine.log = async () => { throw new Error('D1'); }; s.fail = 400; await sendScheduled(s.engine);
  assert.equal(s.q('SELECT status FROM scheduled_messages')[0].status, 'error');
});

test('同じ行を同時に処理しても、クーポンは1枚。取り消しが間に合わなければ、そう伝える', async () => {
  const s = setup(); await s.reply('', { text: '[[coupon:trial]]', at: '2026-12-22T12:00' }); s.now = T0 + 3 * 3600e3;
  await Promise.all([sendScheduled(s.engine), sendScheduled(s.engine)]);
  assert.equal(s.calls.length, 1); assert.equal(s.q('SELECT * FROM coupons').length, 1);
  assert.match(await (await s.reply('', { op: 'unschedule', id: '1' })).text(), /取り消せませんでした/);
});

test('長すぎる画像URLは、予約のときに断る', async () => {
  const s = setup();
  assert.match(await (await s.reply('', { image: `https://example.com/${'a'.repeat(2000)}`, at: '2026-12-22T12:00' })).text(), /送信できませんでした。.*https/);
  assert.equal(s.q('SELECT * FROM scheduled_messages').length, 0);
});

test('壊れた添付の予約があっても、画面は開けて取り消せる。時刻が来たら失敗にして、ほかの予約は送る', async () => {
  const s = setup(), bad = ['', '{', 'null', '{"a":1}', '[{"type":"image"}]'];
  bad.forEach((m, i) => s.env.DB.raw.prepare("INSERT INTO scheduled_messages (user_id,text,media,send_at,created_at) VALUES ('U1',?,?,?,1)").run(i ? `x${i}` : '', m, T0 + 1));
  s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','ok',${T0 + 2},1)`);
  const res = await s.reply('', { op: 'none' }), body = await res.text();
  assert.equal(res.status, 200); assert.match(body, /添付を読めません/); assert.match(body, /value="unschedule"/);
  s.now = T0 + 60e3; await sendScheduled(s.engine); await sendScheduled(s.engine);
  assert.deepEqual(s.calls.map((c) => c.m[0].text), ['ok']);
  assert.deepEqual(s.q('SELECT status FROM scheduled_messages ORDER BY id').map((r) => r.status), ['error', 'error', 'error', 'error', 'error', 'sent']);
  assert.equal((await s.reply('', { op: 'none' })).status, 200);
});

test('名前を差し込んで5000文字を超える本文は送らない', async () => {
  const s = setup(); s.exec(`UPDATE users SET display_name='${'あ'.repeat(20)}'`);
  assert.match(await (await s.reply([IMG], { text: '[[name]]'.repeat(300) })).text(), /長すぎます/);
  assert.equal(s.calls.length, 0);
});
