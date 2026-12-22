// アンカレ・ステップの追加機能
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fakedb.js';
import { Engine } from '../src/engine.js';
import { Line } from '../src/line.js';
import { handleAdmin } from '../src/admin.js';
import { runPending, startDue, resolveTarget, countTarget } from '../src/broadcast.js';
import { waiting, findKeyword, monthly } from '../src/extras.js';
import { sendScheduled } from '../src/reply.js';
import { openLink, trackBubbles } from '../src/links.js';

const T0 = Date.parse('2026-12-20T10:00:00+09:00'), H = 3600e3;
function setup(n = 0) {
  const s = { now: T0, calls: [] };
  const env = { DB: fakeD1(), ADMIN_PASSWORD: 'o:w', PUBLIC_URL: 'https://crm.example', LINE_CHANNEL_SECRET: 'sec', LINE_OA_ID: '@x', __sleep: false };
  const send = async (to, m, key) => { line.calls++; if (line.fail) line.fail(to); s.calls.push({ to: [to].flat(), m, key }); };
  const line = { calls: 0, push: send, multicast: send, reply: async (_, m) => { s.calls.push({ reply: true, m }); }, linkMenu: async () => {}, profile: async () => ({ displayName: 'x' }) };
  const ins = env.DB.raw.prepare('INSERT INTO users (user_id,display_name,blocked,member,store,followed_at) VALUES (?,?,0,?,?,?)');
  for (let i = 0; i < n; i++) ins.run(`U${i}`, `客${i}`, i % 2, ['ohashi', 'hakata'][i % 2], T0 - i * 24 * H);
  const fresh = () => { line.calls = 0; return new Engine(env, line, () => s.now); };
  const req = (path, body, { auth = 'a:o:w', json } = {}) => handleAdmin(new Request(`https://crm.example${path}`, {
    method: body ? 'POST' : 'GET', body: body ? (json ? JSON.stringify(body) : new URLSearchParams(body.op === 'reply' ? { nonce: crypto.randomUUID(), ...body } : body)) : undefined, headers: { authorization: `Basic ${btoa(auth)}` },
  }), env, fresh(), line);
  const api = async (path, body, opt) => (await req(`/admin/broadcast/${path}`, body, { ...opt, json: true })).json();
  const bc = (bubbles, extra = {}) => api('send', { target: 'all', count: n, bubbles, nonce: crypto.randomUUID(), confirm: true, ...extra });
  const exec = (q) => env.DB.raw.exec(q), q = (x) => env.DB.raw.prepare(x).all();
  const cron = async () => { const e = fresh(); await sendScheduled(e); await e.processDue(); await startDue(e); await runPending(e); return e.db.count; };
  return Object.assign(s, { env, line, fresh, req, api, bc, exec, q, cron });
}
const text = (t) => [{ type: 'text', text: t }];
const click = async (s, url, ua = 'Mozilla/5.0 iPhone Line/14') => {
  const [, , code, token] = new URL(url).pathname.split('/');
  const { res, after } = await openLink(new Request(url, { headers: { 'user-agent': ua } }), s.fresh(), code, token); await after; return res;
};

test('予約した一斉配信は、時刻までは送らず、来たら1回だけ送る', async () => {
  const s = setup(4), { id } = await s.bc(text('a'), { at: '2026-12-20T18:00' });
  await s.cron(); assert.equal(s.calls.length, 0);
  assert.match(await (await s.req(`/admin/broadcast?id=${id}`)).text(), /2026-12-20 18:00/); assert.match(await (await s.req('/admin/broadcast')).text(), /<h3>予約中/);
  s.exec("UPDATE users SET blocked=1 WHERE user_id='U3'"); s.now = T0 + 8 * H;
  await Promise.all([s.cron(), s.cron()]); await s.cron();
  assert.deepEqual(s.calls.flatMap((c) => c.to).sort(), ['U0', 'U1', 'U2']); // ブロックは送信時点で除く
  assert.deepEqual(s.q('SELECT status,total FROM broadcasts').map((r) => ({ ...r })), [{ status: 'done', total: 3 }]);
});

test('予約は取り消すと下書きに戻り、過去の日時は断る', async () => {
  const s = setup(2); assert.match((await s.bc(text('a'), { at: '2026-12-20T09:00' })).error, /今より後/); assert.match((await s.bc(text('a'), { at: 'x' })).error, /日時/);
  const { id } = await s.bc(text('a'), { at: '2026-12-20T18:00' });
  const r = await s.req('/admin/broadcast/control', { id, op: 'unschedule' }); assert.equal(r.headers.get('location'), `/admin/broadcast?draft=${id}`);
  s.now = T0 + 9 * H; await s.cron(); assert.equal(s.calls.length, 0); assert.equal(s.q('SELECT status FROM broadcasts')[0].status, 'draft');
});

test('条件指定：タグのAND・OR・除外、店舗、区分、追加日で絞り込む', async () => {
  const s = setup(6), db = s.env.DB;
  s.exec("INSERT INTO user_tags VALUES ('U0','A'),('U0','B'),('U1','A'),('U2','B'),('U3','C'); UPDATE users SET blocked=1 WHERE user_id='U2'");
  const n = (t) => countTarget(db, t);
  assert.equal(await n({ all: ['A', 'B'] }), 1); assert.equal(await n({ any: ['A', 'C'] }), 3); assert.equal(await n({ none: ['A'] }), 3);
  assert.equal(await n({ store: 'hakata', member: '1' }), 3); assert.equal(await n({ from: '2026-12-19', to: '2026-12-19' }), 1); assert.equal(await n({}), 5);
  assert.throws(() => resolveTarget({ store: "x' OR 1=1" })); assert.throws(() => resolveTarget({ from: '2026-12-20', to: '2026-12-01' }));
  assert.equal((await s.api('count', { target: { any: ['A'] } })).count, 2);
  const target = { any: ["A'); DROP TABLE users;--", 'A'], none: ['B'] }; const { id } = await s.bc(text('a'), { target, count: 1 });
  await s.api('run', { id }); assert.deepEqual(s.calls[0].to, ['U1']); assert.match(await (await s.req(`/admin/broadcast?id=${id}`)).text(), /を除く/);
});

test('クリック数の計測：まとめて送り、プレビュー用の読み込みは数えない', async () => {
  const s = setup(3), { id } = await s.bc(text('見て https://a.example/x?y=1。 https://a.example/x?y=1 https://b.example/?openExternalBrowser=1'), { track: { mode: 'count' } });
  await s.api('run', { id }); assert.equal(s.calls.length, 1);
  const urls = s.calls[0].m[0].text.match(/https:\/\/crm\.example\/l\/\w{8}(\?openExternalBrowser=1)?/g); assert.equal(urls.length, 3); assert.equal(urls[0], urls[1]); assert.match(urls[2], /openExternalBrowser/);
  const r = await click(s, urls[0]); assert.equal(r.status, 302); assert.equal(r.headers.get('location'), 'https://a.example/x?y=1');
  await click(s, urls[0], 'facebookexternalhit/1.1;line-poker/1.0'); assert.equal(s.q('SELECT SUM(clicks) AS n FROM links')[0].n, 1);
});

test('誰がクリックしたかの記録：最初のクリックでタグとシナリオ。ユーザーIDをURLに出さず、書き換えた印は無視する', async () => {
  const s = setup(3), { id } = await s.bc(text('https://a.example/'), { track: { mode: 'person', tag: '興味あり', scenario: '44' } });
  await s.api('run', { id }); assert.equal(s.calls.length, 3);
  const url = (u) => s.calls.find((c) => c.to[0] === u).m[0].text; assert.notEqual(url('U0'), url('U1')); assert.ok(!url('U1').includes('U1'));
  await click(s, url('U1')); await click(s, url('U1')); await click(s, `${url('U0').slice(0, -1)}z`); await click(s, url('U0').replace(/\/[^/]+$/, '/1-0000000000000000'));
  assert.deepEqual(s.q('SELECT user_id,n FROM link_clicks').map((r) => ({ ...r })), [{ user_id: 'U1', n: 2 }]);
  assert.deepEqual(s.q('SELECT user_id,tag FROM user_tags').map((r) => r.user_id + r.tag), ['U1興味あり']); assert.equal(s.q("SELECT * FROM enrollments WHERE scenario='44'").length, 1);
  assert.match(await (await s.req(`/admin/links?id=${s.q('SELECT id FROM links WHERE kind IS NULL')[0].id}`)).text(), /クリックした人（1人）/);
  assert.match((await s.bc(text('a'), { track: { mode: 'count', tag: 'x' } })).error, /誰がクリック/);
  assert.equal(trackBubbles(text('https://crm.example/c/1'), { mode: 'count' }, 'https://crm.example').links.length, 0);
});

test('未返信一覧：自動応答だけの人を待ち時間の長い順に出し、返信・対応済みで消える', async () => {
  const s = setup(5), m = (u, dir, at, body, source = 'chat', kind = 'text') => s.env.DB.raw.prepare('INSERT INTO messages (user_id,direction,kind,body,source,at) VALUES (?,?,?,?,?,?)').run(u, dir, kind, body, source, T0 - at * H);
  m('U0', 'in', 2, '質問'); m('U0', 'out', 1.9, '自動', 'reply'); m('U1', 'in', 5, '質問1'); m('U1', 'in', 1, '質問2'); m('U2', 'in', 5, 'x'); m('U2', 'out', 4, '返信');
  m('U3', 'in', 1, '#物販料金表'); m('U3', 'in', 1, 'r=x', 'chat', 'postback'); m('U4', 'in', 24 * 31, '古い');
  const list = async () => (await waiting(s.env.DB, s.now)).map((x) => `${x.user_id}:${x.body}:${x.n}`);
  assert.deepEqual(await list(), ['U1:質問2:2', 'U0:質問:1']);
  assert.match(await (await s.req('/admin/chat?tab=waiting')).text(), /未返信（2人）[\s\S]*客1[\s\S]*5時間[\s\S]*客0/);
  await s.req('/admin/chat?tab=waiting', { op: 'handled', user: 'U1' }); assert.deepEqual(await list(), ['U0:質問:1']);
  await s.req('/admin/user/U0', { op: 'reply', text: '[[name]]へ' }); assert.equal(s.calls[0].m[0].text, '客0さんへ'); assert.deepEqual(await list(), []);
  assert.match(await (await s.req('/admin/chat')).text(), /質問2/);
});

test('1人あての予約送信：時刻に1回だけ送り、取消・失敗・ブロックを扱う', async () => {
  const s = setup(4), book = (u, at = '2026-12-20T12:00') => s.req(`/admin/user/${u}`, { op: 'reply', text: `明日は体験です ${u}`, at });
  assert.equal((await book('U0')).headers.get('location'), '/admin/user/U0?scheduled=1'); await book('U1'); await book('U2'); await book('U3');
  assert.match(await (await book('U0', '2026-12-01T12:00')).text(), /今より後/); assert.match(await (await s.req('/admin/user/U0')).text(), /予約中：2026-12-20 12:00/);
  await s.req('/admin/user/U1', { op: 'unschedule', id: 2 }); s.exec("UPDATE users SET blocked=1 WHERE user_id='U2'"); s.line.fail = (to) => { if (to === 'U3') throw Object.assign(new Error('400'), { status: 400 }); };
  await s.cron(); assert.equal(s.calls.length, 0); s.now = T0 + 3 * H; await Promise.all([s.cron(), s.cron()]); await s.cron();
  assert.deepEqual(s.calls.map((c) => c.to[0]), ['U0']); assert.deepEqual(s.q('SELECT status FROM scheduled_messages ORDER BY id').map((r) => r.status), ['sent', 'cancelled', 'error', 'error']);
});

test('スタッフは返信と下書きだけ。本送信・設定・通知先の変更はできず、パスワードはハッシュで保存する', async () => {
  const s = setup(2), h = await (await s.req('/admin/settings', { op: 'staff_add', login: 'Hanako', name: '花子', role: 'staff' })).text();
  const pass = h.match(/パスワード：<code>(\w{24})</)[1], auth = `hanako:${pass}`; assert.ok(!JSON.stringify(s.q('SELECT * FROM staff')).includes(pass));
  const st = async (p, b, o) => (await s.req(p, b, { auth, ...o })).status;
  assert.equal(await st('/admin'), 200); assert.equal(await st('/admin/user/U0', { op: 'reply', text: 'a' }), 303); assert.match(s.q("SELECT detail FROM events WHERE kind='admin'").at(-1).detail, /花子/);
  assert.ok((await s.api('save', { title: 'x', bubbles: text('a') }, { auth })).id); assert.match((await s.bc(text('a'))).id ? 'ok' : '', /ok/);
  const n = s.q('SELECT * FROM broadcasts').length;
  for (const [p, b, o] of [['/admin/broadcast/send', { target: 'all', count: 2, bubbles: text('a'), nonce: 'n'.repeat(20), confirm: true }, { json: true }], ['/admin/broadcast/control', { id: 1, op: 'resume' }], ['/admin/broadcast/delete', { id: 1 }], ['/admin/settings'], ['/admin/settings', { op: 'staff_add', login: 'zzz', name: 'z', role: 'owner' }], ['/admin/links', { label: 'a', url: 'https://a' }], ['/admin/user/U0', { op: 'notify', on: '1' }]]) assert.equal(await st(p, b, o), 403, p);
  assert.equal(s.q('SELECT * FROM broadcasts').length, n); assert.ok(!(await (await s.req('/admin/broadcast', null, { auth })).text()).includes('id="send"'));
  for (const a of ['hanako:x', 'hanako:', ':', 'nobody:x', "' OR 1=1--:x"]) assert.equal((await s.req('/admin', null, { auth: a })).status, 401);
  await s.req('/admin/settings', { op: 'staff_reset', id: 1 }); assert.equal(await st('/admin'), 401);
});

test('キーワード応答：部分一致、独自の追加。部分一致は未読のまま通知する', async () => {
  const rules = [{ keyword: '#物販料金表', match: 'partial' }, { keyword: '駐車場', match: 'partial', body: '近くに有料駐車場があります' }, { keyword: '駐', match: 'partial', body: 'x' }];
  assert.equal(findKeyword('駐車場はありますか', rules).k.messages[0].text, '近くに有料駐車場があります'); assert.equal(findKeyword('駐車場', rules).partial, false);
  assert.equal(findKeyword('＃物販料金表を見たい', rules).partial, true); assert.equal(findKeyword('#物販料金表を見たい', []), null); assert.equal(findKeyword('constructor', rules), null);
  const s = setup(2); s.exec("UPDATE users SET notify=1 WHERE user_id='U1'");
  await s.req('/admin/settings', { op: 'keyword_save', keyword: '駐車場', match: 'partial', body: '[[store]]の近くにあります' });
  assert.match(await (await s.req('/admin/settings', { op: 'keyword_save', keyword: 'メンバー登録申込（大橋）', match: 'partial' })).text(), /完全一致だけ/);
  const say = (t, id) => s.fresh().handleEvent({ type: 'message', replyToken: 'r', timestamp: s.now, source: { userId: 'U0' }, message: { type: 'text', id, text: t } });
  await say('駐車場はありますか', '1'); assert.equal(s.calls.filter((c) => c.reply).length, 1); assert.equal(s.calls[0].m[0].text, 'アンカレッジ大橋の近くにあります'); assert.equal(s.calls.filter((c) => c.to?.[0] === 'U1').length, 1);
});

test('定型文・リンク・集計・通数の画面', async () => {
  const s = setup(3); s.line.quota = async () => ({ limit: 5000, used: 1200 });
  await s.req('/admin/settings', { op: 'template_save', title: '持ち物', body: '</textarea><script>x' }); const u = await (await s.req('/admin/user/U0')).text(); assert.ok(u.includes('持ち物') && !u.includes('<script>x'));
  await s.req('/admin/links', { label: '駅前チラシ', url: 'https://line.me/R/ti/p/%40x' }); assert.match(await (await s.req('/admin/links')).text(), /駅前チラシ/); assert.match(await (await s.req('/admin/links', { label: 'a', url: 'javascript:alert(1)' })).text(), /https:\/\/ で始まる/);
  assert.match(await (await s.req('/admin/stats')).text(), /残り 3,800通/); assert.equal((await monthly(s.env.DB, s.now))[0].added, 3); assert.equal((await monthly(s.env.DB, s.now)).length, 6);
  const line = new Line('t', async (url) => new Response(JSON.stringify(url.endsWith('quota') ? { type: 'limited', value: 5000 } : { totalUsage: 10 }))); assert.deepEqual(await line.quota(), { limit: 5000, used: 10 });
});

test('画像・動画は小さく表示し、動画は押すまで読み込まない。定期実行は問い合わせの上限に収まる', async () => {
  const s = setup(60); s.exec(`INSERT INTO messages (user_id,direction,kind,media_url,source,at) VALUES ('U0','in','image','/admin/chat-media/1','chat',1),('U0','in','video','/admin/chat-media/2','chat',2)`);
  const h = await (await s.req('/admin/user/U0')).text(); assert.equal((h.match(/class="thumb/g) || []).length, 2); assert.ok(!h.includes('<video')); assert.match(h, /loading="lazy"/); assert.match(h, /<title>客0｜アンカレ・ステップ/);
  for (let i = 0; i < 60; i++) s.exec(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('U${i}','44',0,1,'active',1)`);
  for (let i = 0; i < 6; i++) s.exec(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U${i}','a',1,1)`);
  await s.bc(text('[[name]] https://a.example'), { at: '2026-12-20T11:00', track: { mode: 'person' } }); s.now = T0 + 2 * H;
  for (let i = 0; i < 12; i++) { const n = await s.cron(); assert.ok(n <= 48, String(n)); assert.ok(s.line.calls <= 45, String(s.line.calls)); }
  for (const ui of ['/admin/broadcast', '/admin/chat', '/admin/settings', '/admin/stats', '/admin/links']) for (const m of (await (await s.req(ui)).text()).matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(m[1]);
});

test('スタッフを友だちから探して追加する。名前とIDは自動で入り、同じ人は二重に追加しない', async () => {
  const s = setup(4); s.exec("INSERT INTO user_tags VALUES ('U2','スタッフ'); UPDATE users SET display_name='100%<b>' WHERE user_id='U3'");
  const page = async (p, b) => (await s.req(p, b)).text();
  const first = await page('/admin/settings'); assert.ok(first.includes('客2<br>') && !first.includes('客1<br>'));
  const found = await page('/admin/settings?staff_q=' + encodeURIComponent('客1')); assert.ok(found.includes('客1<br>') && !found.includes('客2<br>'));
  const odd = await page('/admin/settings?staff_q=%25'); assert.ok(odd.includes('100%&lt;b&gt;') && !odd.includes('客1<br>'));
  s.line.profile = async (id) => { if (id === 'U1') throw new Error('404'); return { pictureUrl: 'https://profile.line-scdn.net/' + id }; };
  assert.match(await page('/admin/settings'), /line-scdn\.net\/U2/); assert.ok((await page('/admin/settings?staff_q=' + encodeURIComponent('客1'))).includes('客1<br>'));
  const pick = await page('/admin/settings?pick=U2'); assert.match(pick, /name="name" maxlength="50" value="客2"/); assert.match(pick, /name="login" maxlength="30" value="staff01"/);
  const h = await page('/admin/settings', { op: 'staff_add', user: 'U2', role: 'staff', notify: '1' }); assert.match(h, /<code>staff01</); assert.ok(h.indexOf('id="staff"') < h.indexOf('<code>staff01<')); assert.match(h, /追加済み（staff01）/);
  const pass = h.match(/パスワード：<code>(\w{24})</)[1]; assert.equal((await s.req('/admin', null, { auth: 'staff01:' + pass })).status, 200);
  assert.match(await page('/admin/settings', { op: 'staff_add', user: 'U2' }), /すでに追加/); assert.match(await page('/admin/settings', { op: 'staff_add', user: 'zz' }), /見つかりません/);
  assert.match(await page('/admin/settings', { op: 'staff_add', name: '山田' }), /<code>staff02</); assert.deepEqual(s.q('SELECT name,user_id FROM staff ORDER BY id').map((r) => [r.name, r.user_id]), [['客2', 'U2'], ['山田', null]]);
  const notify = () => s.q("SELECT notify FROM users WHERE user_id='U2'")[0].notify; assert.equal(notify(), 1); await page('/admin/settings', { op: 'staff_notify', id: 1, on: '0' }); assert.equal(notify(), 0);
  s.calls.length = 0; await page('/admin/settings', { op: 'staff_send', id: 1 }); assert.deepEqual(s.calls.map((c) => c.to[0]), ['U2']); assert.match(s.calls[0].m[0].text, /staff01/); assert.ok(!s.calls[0].m[0].text.includes(pass));
  assert.match(await page('/admin/settings', { op: 'staff_send', id: 2 }), /つながっていない/); assert.equal(s.calls.length, 1);
});

test('ログインを10回まちがえた接続元は15分ログインできない。ほかの接続元と正しい人は入れる（STEP-003）', async () => {
  const s = setup(1);
  const go = (auth, ip = '203.0.113.1') => handleAdmin(new Request('https://crm.example/admin', { headers: { authorization: `Basic ${btoa(auth)}`, 'cf-connecting-ip': ip } }), s.env, s.fresh(), s.line);
  const plain = () => handleAdmin(new Request('https://crm.example/admin', { headers: { 'cf-connecting-ip': '203.0.113.1' } }), s.env, s.fresh(), s.line);
  assert.equal((await plain()).status, 401); // 認証なしの最初の問い合わせは数えない
  for (let i = 0; i < 10; i++) assert.equal((await go('a:wrong' + i)).status, 401);
  const locked = await go('a:o:w');
  assert.equal(locked.status, 429); assert.equal(locked.headers.get('retry-after'), '900'); // 正しいパスワードでも、この間は入れない
  assert.equal((await go('a:o:w', '198.51.100.7')).status, 200); // 別の接続元は入れる
  assert.equal(s.q("SELECT count FROM login_failures WHERE ip='203.0.113.1'")[0].count, 10);
  s.now += 15 * 60e3; // 15分たつと、また入れる
  assert.equal((await go('a:o:w')).status, 200);
  assert.equal((await go('a:wrong')).status, 401); assert.equal(s.q("SELECT count FROM login_failures WHERE ip='203.0.113.1'")[0].count, 1); // 数え直し
  // D1 が使えないときは 503（パスワードは確かめない。A5 指摘1）
  const e = s.fresh(), real = e.db;
  e.db = { prepare: (sql) => (/login_failures/.test(sql) ? { bind: () => ({ first: async () => { throw new Error('D1 down'); } }) } : real.prepare(sql)) };
  const down = await handleAdmin(new Request('https://crm.example/admin', { headers: { authorization: `Basic ${btoa('a:o:w')}`, 'cf-connecting-ip': '198.51.100.8' } }), s.env, e, s.line);
  assert.equal(down.status, 503); assert.equal(down.headers.get('retry-after'), '60');
  // 枠を取ったあと、スタッフの照合で D1 が失敗しても 503（A6 指摘1）
  const e2 = s.fresh(), real2 = e2.db;
  e2.db = { prepare: (sql) => (/FROM staff/.test(sql) ? { bind: () => ({ first: async () => { throw new Error('D1 down'); } }) } : real2.prepare(sql)) };
  const down2 = await handleAdmin(new Request('https://crm.example/admin', { headers: { authorization: `Basic ${btoa('staff01:pw')}`, 'cf-connecting-ip': '198.51.100.9' } }), s.env, e2, s.line);
  assert.equal(down2.status, 503); assert.equal(down2.headers.get('retry-after'), '60');
});

test('ログイン制限：同時の失敗も数える／IPv6 は /64 でまとめる／D1 の障害中は確かめずに断る（A5 で変更）／多くの所からの攻撃では新しい接続元を断る（STEP-003 A1 の指摘）', async () => {
  const { login, clientKey, cleanLoginFailures, LOGIN_LIMIT } = await import('../src/staff.js');
  const s = setup(1);
  const rq = (auth, ip) => new Request('https://crm.example/admin', { headers: { authorization: `Basic ${btoa(auth)}`, ...(ip ? { 'cf-connecting-ip': ip } : {}) } });
  const count = (k) => s.q(`SELECT count FROM login_failures WHERE ip='${k}'`)[0]?.count;
  // 同時に来た失敗：期限切れの行があっても、全部が新しい回に数えられる
  s.exec(`INSERT INTO login_failures VALUES ('203.0.113.5', 9, ${s.now - 20 * 60e3})`);
  await Promise.all([1, 2, 3].map((i) => login(rq('a:x' + i, '203.0.113.5'), s.env, s.env.DB, s.now)));
  assert.equal(count('203.0.113.5'), 3);
  // IPv6：同じ /64 の別のアドレスは同じキー
  assert.equal(clientKey(rq('a:b', '2001:DB8:0:1::5')), '2001:db8:0:1::/64');
  assert.equal(clientKey(rq('a:b', '2001:db8:0:1:aaaa:bbbb:cccc:dddd')), '2001:db8:0:1::/64');
  assert.equal(clientKey(rq('a:b', '::1')), '0:0:0:0::/64'); assert.equal(clientKey(rq('a:b')), 'none'); assert.equal(clientKey(rq('a:b', 'x<y')), 'none');
  assert.equal(clientKey(rq('a:b', '::ffff:192.0.2.1')), '192.0.2.1'); assert.equal(clientKey(rq('a:b', '::ffff:c000:201')), '192.0.2.1');
  for (const bad of ['999.0.0.1', '2001:db8:0:1', '2001:db8::1::2', ':::1']) assert.equal(clientKey(rq('a:b', bad)), 'none', bad);
  // D1 が読めないときは、パスワードを確かめずに断る（制限が効かないまま確かめない。A5 指摘1）
  let staffReads = 0;
  const broken = { prepare: (sql) => (/login_failures/.test(sql) ? { bind: () => ({ first: async () => { throw new Error('D1 down'); }, run: async () => { throw new Error('D1 down'); } }) } : (/FROM staff/.test(sql) && staffReads++, s.env.DB.prepare(sql))) };
  assert.deepEqual(await login(rq('a:o:w', '198.51.100.1'), s.env, broken, s.now), { unavailable: true });
  assert.deepEqual(await login(rq('staff01:pw', '198.51.100.1'), s.env, broken, s.now), { unavailable: true });
  assert.equal(staffReads, 0);
  // 失敗している接続元が上限に達したら、記録の無い接続元は確かめる前に断る（書き込まない）
  for (let i = 0; i < LOGIN_LIMIT.maxKeys; i++) s.exec(`INSERT INTO login_failures VALUES ('10.0.0.${i}', 1, ${s.now})`);
  const before = s.q('SELECT COUNT(*) AS n FROM login_failures')[0].n;
  assert.ok((await login(rq('a:o:w', '192.0.2.9'), s.env, s.env.DB, s.now)).locked > 0);
  assert.equal(s.q('SELECT COUNT(*) AS n FROM login_failures')[0].n, before);
  // 期限が切れた行は cron で消え、また入れる
  s.now += LOGIN_LIMIT.windowMs; await cleanLoginFailures(s.env.DB, s.now);
  assert.equal(s.q('SELECT COUNT(*) AS n FROM login_failures')[0].n, 0);
  assert.equal((await login(rq('a:o:w', '192.0.2.9'), s.env, s.env.DB, s.now)).me.role, 'owner');
});

test('ログイン制限：上限ちょうどで同時に来ても超えない／新しい接続元の上限も同時に超えない／書き込みの失敗では確かめずに断る（A5 で変更）／成功は枠を返す（STEP-003 A2 の指摘）', async () => {
  const { login, LOGIN_LIMIT } = await import('../src/staff.js');
  const s = setup(1);
  const rq = (auth, ip) => new Request('https://crm.example/admin', { headers: { authorization: `Basic ${btoa(auth)}`, 'cf-connecting-ip': ip } });
  // 残り 1 回のところへ 3 つ同時：パスワードを確かめられるのは 1 つだけ
  s.exec(`INSERT INTO login_failures VALUES ('203.0.113.7', 9, ${s.now})`);
  const r = await Promise.all([1, 2, 3].map((i) => login(rq('a:x' + i, '203.0.113.7'), s.env, s.env.DB, s.now)));
  assert.equal(r.filter((x) => x.locked).length, 2); assert.equal(r.filter((x) => 'me' in x).length, 1);
  assert.equal(s.q("SELECT count FROM login_failures WHERE ip='203.0.113.7'")[0].count, 10); // 断った 2 つは書かない（A3 指摘2）
  // 残り 1 回のところへ、正しい人と 2 つのまちがいが同時：正しい人が通れば数は 9 のまま
  s.exec("UPDATE login_failures SET count=9 WHERE ip='203.0.113.7'");
  const mixed = await Promise.all(['a:o:w', 'a:x8', 'a:x9'].map((a) => login(rq(a, '203.0.113.7'), s.env, s.env.DB, s.now)));
  assert.equal(mixed[0].me.role, 'owner'); assert.ok(mixed[1].locked && mixed[2].locked);
  assert.equal(s.q("SELECT count FROM login_failures WHERE ip='203.0.113.7'")[0].count, 9);
  // 失敗中の接続元が 29 のところへ、新しい接続元が 2 つ同時：枠が取れるのは 1 つだけ
  s.exec('DELETE FROM login_failures');
  for (let i = 0; i < LOGIN_LIMIT.maxKeys - 1; i++) s.exec(`INSERT INTO login_failures VALUES ('10.0.1.${i}', 1, ${s.now})`);
  const two = await Promise.all(['192.0.2.20', '192.0.2.21'].map((ip) => login(rq('a:bad', ip), s.env, s.env.DB, s.now)));
  assert.equal(two.filter((x) => x.locked).length, 1);
  assert.equal(s.q(`SELECT COUNT(*) AS n FROM login_failures WHERE count > 0 AND first_at > ${s.now - LOGIN_LIMIT.windowMs}`)[0].n, LOGIN_LIMIT.maxKeys);
  // count 0 の行（正しいログインのあと）が残っていても、上限 30 を超えない（A3 指摘1）
  s.exec(`INSERT INTO login_failures VALUES ('192.0.2.30', 0, ${s.now})`);
  assert.ok((await login(rq('a:bad', '192.0.2.30'), s.env, s.env.DB, s.now)).locked);
  assert.equal(s.q(`SELECT COUNT(*) AS n FROM login_failures WHERE count > 0 AND first_at > ${s.now - LOGIN_LIMIT.windowMs}`)[0].n, LOGIN_LIMIT.maxKeys);
  // 上限に達した接続元は、その接続元の残り時間を返す
  s.exec("DELETE FROM login_failures"); s.exec(`INSERT INTO login_failures VALUES ('192.0.2.40', 10, ${s.now - 60e3})`);
  assert.equal((await login(rq('a:bad', '192.0.2.40'), s.env, s.env.DB, s.now)).locked, LOGIN_LIMIT.windowMs - 60e3);
  // 断ったあとの読み直しが失敗しても、断ったまま（A4 指摘1）。読むたびに 1 回だけ数え、
  // 1 回目は「残り 1 回」に見せ（実際の行は 10 なので枠は取れない）、2 回目（読み直し）で失敗させる（A5 指摘2）
  s.exec("DELETE FROM login_failures"); s.exec(`INSERT INTO login_failures VALUES ('192.0.2.41', 10, ${s.now - 60e3})`);
  let reads = 0, injected = false;
  const flaky = { prepare: (sql) => {
    if (!/^SELECT count, first_at/.test(sql)) return s.env.DB.prepare(sql);
    const n = ++reads;
    if (n === 1) return { bind: () => ({ first: async () => ({ count: 9, first_at: s.now }) }) };
    if (n === 2) return { bind: () => ({ first: async () => { injected = true; throw new Error('read failed'); } }) };
    return s.env.DB.prepare(sql);
  } };
  assert.equal((await login(rq('a:o:w', '192.0.2.41'), s.env, flaky, s.now)).locked, LOGIN_LIMIT.windowMs); // 実際の行なら残りは 14 分
  assert.equal(reads, 2); assert.ok(injected);
  // 返す書き込みが同期的に失敗しても、ログインの結果は変わらない（A4 指摘2）
  s.exec("DELETE FROM login_failures");
  const nore = { prepare: (sql) => { if (/^UPDATE login_failures/.test(sql)) throw new Error('prepare failed'); return s.env.DB.prepare(sql); } };
  assert.equal((await login(rq('a:o:w', '198.51.100.5'), s.env, nore, s.now)).me.role, 'owner');
  // 確かめる途中でエラーになったら、枠を返す（まちがいとして数えない。A3 指摘3）
  s.exec("DELETE FROM login_failures");
  const boom = { prepare: (sql) => (/FROM staff/.test(sql) ? { bind: () => ({ first: async () => { throw new Error('staff lookup failed'); } }) } : s.env.DB.prepare(sql)) };
  assert.deepEqual(await login(rq('staff01:pw', '198.51.100.4'), s.env, boom, s.now), { unavailable: true }); // 503 になる（A6 指摘1）
  assert.equal(s.q("SELECT count FROM login_failures WHERE ip='198.51.100.4'")[0].count, 0);
  // 読めるが書けないとき（無料枠の書き込みを使い切ったときなど）も、確かめずに断る（A5 指摘1）
  const ro = { prepare: (sql) => (/INSERT INTO login_failures|UPDATE login_failures/.test(sql) ? { bind: () => ({ first: async () => { throw new Error('write failed'); }, run: async () => { throw new Error('write failed'); } }) } : s.env.DB.prepare(sql)) };
  assert.deepEqual(await login(rq('a:bad', '198.51.100.3'), s.env, ro, s.now), { unavailable: true });
  assert.deepEqual(await login(rq('a:o:w', '198.51.100.3'), s.env, ro, s.now), { unavailable: true });
  // 正しいログインは枠を返す（数は増えない）。掃除で count 0 の行は消える
  s.exec('DELETE FROM login_failures');
  await login(rq('a:bad', '198.51.100.9'), s.env, s.env.DB, s.now);
  for (let i = 0; i < 5; i++) assert.equal((await login(rq('a:o:w', '198.51.100.9'), s.env, s.env.DB, s.now)).me.role, 'owner');
  assert.equal(s.q("SELECT count FROM login_failures WHERE ip='198.51.100.9'")[0].count, 1);
  await login(rq('a:o:w', '198.51.100.10'), s.env, s.env.DB, s.now);
  assert.equal(s.q("SELECT count FROM login_failures WHERE ip='198.51.100.10'")[0].count, 0);
  const { cleanLoginFailures } = await import('../src/staff.js'); await cleanLoginFailures(s.env.DB, s.now);
  assert.equal(s.q("SELECT COUNT(*) AS n FROM login_failures WHERE ip='198.51.100.10'")[0].n, 0);
});
