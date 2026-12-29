// 切替で必ず使う入口の回帰テスト（STEP-016 B7）：入会QR・クーポン・Webhook の署名・定期実行・切り戻し・書き出し
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/index.js';
import { KEYWORDS } from '../src/config/content.js';
import { buildCutover } from '../scripts/lib/cutover.mjs';
import { pieces, readOnly, SAVES, summary } from '../scripts/lib/d1check.mjs';
import { convertAll, freshMessages } from '../scripts/lib/proline.mjs';
import { IMPORT_COLS } from '../src/importer.js';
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

const seed = (e, now) => {
  const run = (sql) => e.DB.raw.exec(sql), bubbles = JSON.stringify([{ type: 'text', text: '配信' }]);
  run(`INSERT INTO users (user_id,display_name,blocked,updated_at) VALUES ('U1','A',0,1),('U2','B',0,1)`);
  run(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('U1','44',3,1,'active',1)`);
  for (const [st, n] of [['scheduled', 'a'], ['sending', 'b'], ['draft', 'c'], ['done', 'd']]) run(`INSERT INTO broadcasts (status,title,bubbles,target,nonce,send_at,created_at,updated_at) VALUES ('${st}','x','${bubbles}','all','${n}',1,1,1)`);
  run(`INSERT INTO broadcast_recipients (broadcast_id,user_id) VALUES (2,'U1')`);
  run(`INSERT INTO scheduled_messages (user_id,text,send_at,created_at) VALUES ('U1','個別',${now + 3600e3},1)`);
  return run;
};
const none = () => buildCutover({ contacts: [], rooms: {} }, convertAll({ contacts: [], rooms: {} }), { until: 0, now: 5 }).files;
const pushes = (sent) => sent.filter(([, p]) => p.startsWith('/message/'));

test('配信の停止: 止めると、あとから始まったシナリオも一斉配信もルールも送らない。位置と予約は変わらず、再開すると続きから送る', async () => {
  const e = env(), run = seed(e, Date.now()), all = async (q) => (await e.DB.prepare(q).all()).results;
  const before = [await all('SELECT * FROM enrollments'), await all('SELECT * FROM broadcasts')];
  for (let i = 0; i < 2; i++) run(none()['stop.sql']); // 2回流しても同じ
  await withLine(async (sent) => {
    await worker.scheduled({}, e, ctx); await settle();
    assert.deepEqual(pushes(sent), []);
    assert.deepEqual([await all('SELECT * FROM enrollments'), await all('SELECT * FROM broadcasts')], before);
    assert.equal((await e.DB.prepare('SELECT status FROM scheduled_messages').first()).status, 'waiting');
    // 停止の確認のあとに、管理画面やリンクから始まったもの
    const auth = { authorization: `Basic ${btoa('o:pw')}`, 'content-type': 'application/x-www-form-urlencoded', origin: B };
    const post = (p, o) => worker.fetch(new Request(`${B}${p}`, { method: 'POST', headers: auth, body: new URLSearchParams(o) }), e, ctx);
    assert.equal((await post('/admin/user/U2', { op: 'start', scenario: '53' })).status, 200);
    run(`INSERT INTO rules (name,trigger,match,actions,created_at,updated_at) VALUES ('r','tag','T','{"text":"ルール"}',1,1)`);
    await post('/admin/user/U2', { op: 'tag_add', tag: 'T' });
    run('UPDATE enrollments SET next_at=1'); await worker.scheduled({}, e, ctx); await settle();
    assert.deepEqual(pushes(sent), []); assert.equal((await all("SELECT * FROM enrollments WHERE status='active'")).length, 2);
    // 切替の「保留」は、画面から消してからでないと始められない
    run("INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('U2','21',1,1,'held',1)");
    const held = await (await post('/admin/user/U2', { op: 'start', scenario: '21' })).text(); assert.match(held, /「保留」があるため、始めていません/); assert.match(held, /value="stop"><input type="hidden" name="scenario" value="21"/);
    await post('/admin/user/U2', { op: 'stop', scenario: '21' }); await post('/admin/user/U2', { op: 'start', scenario: '21' });
    assert.deepEqual((await all("SELECT status FROM enrollments WHERE scenario='21' ORDER BY id")).map((r) => r.status), ['cancelled', 'active']); run("DELETE FROM enrollments WHERE scenario='21'");
    // 画面に「停止中」と出て、ボタンで再開できる
    const page = await (await worker.fetch(new Request(`${B}/admin/settings`, { headers: auth }), e, ctx)).text();
    assert.match(page, /配信：停止中/); assert.match(page, /送信待ちのシナリオ 2件/);
    run("DELETE FROM enrollments WHERE user_id='U2'");
    run("INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('U2','21',1,1,'held',1)");
    assert.match(await (await post('/admin/settings', { op: 'delivery', to: 'go' })).text(), /「保留」が 1件残っているため、再開していません[\s\S]*配信：停止中/);
    run("DELETE FROM enrollments WHERE user_id='U2'");
    // 切替の途中（最後の差分が終わる前）は、保留が 0 件でも再開しない
    run("INSERT INTO flags VALUES ('cutover','1')"); assert.match(await (await post('/admin/settings', { op: 'delivery', to: 'go' })).text(), /最後の差分がまだ終わっていない[\s\S]*配信：停止中/); run("INSERT INTO flags VALUES ('cutover_done','2')");
    assert.match(await (await post('/admin/settings', { op: 'delivery', to: 'go' })).text(), /配信：動いています/);
    await worker.scheduled({}, e, ctx); await settle();
    assert.equal((await all("SELECT step FROM enrollments"))[0].step, 4);
    assert.ok(pushes(sent).length >= 2); // シナリオの続きと、一斉配信
    assert.match(await (await post('/admin/settings', { op: 'delivery', to: 'stop' })).text(), /配信：停止中/);
  });
});

test('配信の停止: 確かめた直後に止めても、次の人を送り始めない。待ちを残したまま「完了」にもしない', async () => {
  // 「送る人を確保する」直前と「次の通へ進める」直前に、割り込んで止める
  for (const [cut, stop] of [[/SET status=1 WHERE/, "INSERT INTO flags VALUES ('delivery','stop')"], [/SET status=1 WHERE/, "UPDATE broadcasts SET status='paused' WHERE id=2"], [/SET step=step\+1/, "INSERT INTO flags VALUES ('delivery','stop')"]]) {
    const e = env(), run = seed(e, Date.now()), prepare = e.DB.prepare; let hit = 0;
    run("DELETE FROM broadcasts WHERE id=1"); if (!/step/.test(cut.source)) run('DELETE FROM enrollments');
    e.DB.prepare = (sql) => { if (cut.test(sql) && !hit++) run(stop); return prepare(sql); };
    await withLine(async (sent) => { await worker.scheduled({}, e, ctx); await settle(); assert.ok(hit); assert.deepEqual(pushes(sent), [], cut.source); });
    assert.equal((await prepare('SELECT status FROM broadcast_recipients').first()).status, 0);
    assert.notEqual((await prepare('SELECT status FROM broadcasts WHERE id=2').first()).status, 'done');
  }
});

test('一斉配信: 別の回が先に「完了」にしても、送れずに待ちへ戻した人が残っていれば「一時停止」になる', async () => {
  const e = env(), run = seed(e, Date.now()), real = globalThis.fetch; run('DELETE FROM broadcasts WHERE id<>2'); run('DELETE FROM enrollments');
  globalThis.fetch = async () => { run("UPDATE broadcasts SET status='done' WHERE id=2"); return new Response('{}', { status: 429 }); };
  try { await worker.scheduled({}, e, ctx); await settle(); } finally { globalThis.fetch = real; }
  assert.equal((await e.DB.prepare('SELECT status FROM broadcasts').first()).status, 'paused');
  assert.equal((await e.DB.prepare('SELECT status FROM broadcast_recipients').first()).status, 0);
});

test('最後の差分: 2 回目の書き出しに合わせて直し、CRM が先に動かした人は変えずに一覧へ出す。別の回の SQL はエラーで止まる', async () => {
  const e = env(), run = (sql) => e.DB.raw.exec(sql), until = Date.parse('2027-01-06T09:00:00+09:00'), now = until + 3600e3, U = [1, 2, 3, 4, 5, 6, 7, 8].map(id);
  const rows = async (q) => (await e.DB.prepare(q).all()).results.map((r) => Object.values(r).join()), one = async (q) => (await e.DB.prepare(q).first());
  const step = (t, at) => ({ message_type: 'text', message_template_id: t, created_at: at }), A = [step('srOJix58YS', '2027/01/05 18:01:00')], tag = (...l) => l.map((name) => ({ name }));
  const person = (n, tags, o = {}) => ({ id: `c${n}`, displayName: 'A', is_follow: true, profile_url: `https://x/image_${U[n - 1]}.png`, tags, room: A, ...o });
  const build = (contacts, o) => { const d = { contacts, rooms: Object.fromEntries(contacts.map((c) => [c.id, c.room])) }; return buildCutover(d, convertAll(d, { extra: [{ user_id: U[2], display_name: 'ID だけ' }] }), { until, ...o }); };
  // 1 回目: 3 は LINE の ID だけ分かる人。2・4・6・7・8 はそのあと変わる
  const late = { message_type: 'text', content: 'ちょうど', reply_to: 1, sended_at: '2027/01/06 09:00:00' };
  const one1 = build([person(1, tag('大橋'), { room: [...A, late] }), person(2, tag('大橋')), person(4, tag('見込み客')), person(6, tag('大橋')), person(7, tag('大橋')), person(8, tag('大橋'))], { now }), f = one1.files;
  assert.ok(!f['4-start.sql'] && !f['check-start.sql']); // 朝のフォルダからは始められない
  assert.deepEqual(one1.late.map((x) => x.id), ['c1']); const h0 = one1.held[0];
  assert.throws(() => run(f['2-users.sql'])); assert.throws(() => run(f['3-held.sql'])); assert.deepEqual(await rows('SELECT user_id FROM users'), []); // 印が無ければ入らない
  run(f['stop.sql']); for (let i = 0; i < 2; i++) for (const k of ['1-clear-test.sql', '2-users.sql', '3-held.sql']) run(f[k]);
  assert.deepEqual({ ...(await one(f['check.sql'])) }, { 停止中: 1, この回の印: 1, 保留の予定: 6, 入った: 6, ブロック中か未登録: 0, CRMが先に動かした人の分: 0, 理由の分からないもの: 0, 位置がちがうもの: 0, 前からの続き: 0 });
  // CRM が 4 の店舗を先に変え、5 は Webhook を変えたあとに友だち追加してあいさつが進行中
  run(`UPDATE users SET store='hakata', updated_at=${now + 5} WHERE user_id='${U[3]}'`); run(`INSERT INTO users (user_id,blocked,updated_at) VALUES ('${U[4]}',0,${now + 6})`);
  run(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('${U[4]}','26',1,1,'active',${now + 6})`);
  // 2 回目: 6 は結び付かなくなり、7 はブロック、8 は続きが無くなった
  const [two, two2] = [now + 3600e3, now + 7200e3].map((at) => build([person(1, tag('大橋')), person(2, tag('博多', 'メンバー')), person(3, tag('荒江')), person(4, tag('大橋')), person(5, tag('長浜')), person(7, tag('大橋'), { is_follow: false }), person(8, tag('大橋'), { room: [] })], { now: at, first: { now: one1.run, held: one1.held.map((h) => (h.user_id === U[0] ? { ...h, step: h.step - 1 } : h)), state: one1.state } })), g = two.files;
  assert.ok(!g['1-clear-test.sql'] && !g['2-users.sql'] && !g['3-held.sql']); assert.deepEqual(two.gone, [U[5]]);
  run(`UPDATE enrollments SET step=step-1, next_at=1 WHERE user_id='${U[0]}'`); // 1 回目の位置が古かったとき
  assert.throws(() => run(g['4-start.sql'])); // 最後の差分を流すまで始められない
  assert.deepEqual(two.late.map((x) => [x.id, x.履歴なし]), [['c8', true]]); // 友だちになっただけの人も、確かめる一覧に出す
  // 小分けにして流しても（d1-apply.mjs）、同じ結果になる
  const cut = pieces(g['last-users.sql'], 1500); assert.ok(cut.length > 3); assert.equal(cut.join('\n'), g['last-users.sql']); assert.equal(pieces(g['last-users.sql'], 50), null);
  // どこで止まっても、続きのある人の保留は消えない（止まっている間に CRM が動かしても、続きが残る）
  for (const x of cut) { run(x); assert.equal((await rows(`SELECT id FROM enrollments WHERE status='held' AND user_id='${U[0]}'`)).length, 1); } run(g['last-users.sql']);
  assert.deepEqual(await rows('SELECT user_id,store,member,blocked FROM users ORDER BY user_id'), [[0, 'ohashi,0,0'], [1, 'hakata,1,0'], [2, 'arae,0,0'], [3, 'hakata,0,0'], [4, ',0,0'], [5, 'ohashi,0,0'], [6, 'ohashi,0,1'], [7, 'ohashi,0,0']].map(([i, x]) => `${U[i]},${x}`));
  assert.deepEqual(await rows(`SELECT tag FROM user_tags WHERE user_id='${U[1]}' ORDER BY tag`), ['メンバー', '博多']); assert.deepEqual(await rows(`SELECT tag FROM user_tags WHERE user_id='${U[4]}'`), []);
  // 保留は 2 回目の内容。4 は 1 回目のまま、5 には足さない
  assert.deepEqual(await rows("SELECT user_id,step,next_at FROM enrollments WHERE status='held' ORDER BY user_id"), [0, 1, 2, 3].map((i) => `${U[i]},${h0.step},${h0.next_at}`));
  assert.deepEqual((await e.DB.prepare(g['check-last.sql']).all()).results.map((r) => [r.user_id, r.理由, !!r.今の保留, !!r.CRMで進行中, !!r.プロラインの続き]).sort(), [[U[3], 'CRMが先に動かした', true, false, true], [U[4], 'CRMが先に動かした', false, true, true], [U[5], '2回目の書き出しにいない', false, false, false]]);
  assert.deepEqual((await e.DB.prepare(g['check-last.sql']).all()).results.filter((r) => r.user_id === U[3]).map((r) => [r.今の店舗とタグ, two.plan[r.user_id].店舗とタグ]), [['hakata、見込み客、見込み客', 'ohashi、見込み客、大橋']]);
  { const [r] = (await e.DB.prepare(g['check-last.sql']).all()).results.filter((x) => x.user_id === U[3]); for (const x of [r.今の名前と追加日時とメニュー, two.plan[U[3]].ほか]) assert.match(x, /^[^/]* \/ (\d{4}-\d\d-\d\d \d\d:\d\d)? \/ \w* \/ (ブロック)?$/); }
  assert.equal((await one(`SELECT display_name FROM users WHERE user_id='${U[2]}'`)).display_name, 'A'); // 1 回目は LINE の名前だけだった人
  const start = async (o) => { const r = await one(g['check-start.sql']); for (const [k, v] of Object.entries(o)) assert.equal(r[k], v, k); };
  await start({ 最後の差分: 1, 停止中: 1, この回の印: 1, 保留の予定: 5, 入った: 4, ブロック中か未登録: 0, CRMが先に動かした人の分: 1, 理由の分からないもの: 0, 位置がちがうもの: 0, 残った保留: 4 });
  run(`UPDATE enrollments SET step=step+1 WHERE user_id='${U[1]}'`); await start({ 位置がちがうもの: 1 }); run(g['last-users.sql']); await start({ 位置がちがうもの: 0, 同じシナリオの重複: 0 });
  run(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) SELECT user_id,scenario,0,1,'active',9 FROM enrollments WHERE user_id='${U[1]}'`); await start({ 同じシナリオの重複: 1 }); run('DELETE FROM enrollments WHERE created_at=9');
  // 作り直した別の「最後の差分」と、始めたあとに流したものは、エラーで止まる
  assert.throws(() => run(two2['last-users.sql'])); run(g['4-start.sql']); assert.throws(() => run(g['last-users.sql'])); run(`UPDATE enrollments SET status='held' WHERE status='active' AND created_at=${now}`);
  // 1 人を手で止めて始める。手で止めたものは、もう一度流しても戻らない
  run(`UPDATE enrollments SET status='cancelled' WHERE user_id='${U[0]}'`); run(g['last-users.sql']); run(g['4-start.sql']); await start({ 残った保留: 0, 始まる: 3, 手で止めた: 1, CRMで始まったもの: 1, 理由の分からないもの: 0 });
  run(`DELETE FROM enrollments WHERE user_id='${U[1]}'`); await start({ 理由の分からないもの: 1 }); // 行が消えていれば分かる
  // 別の回の SQL は、どれもエラーで止まり、何も変えない
  const other = build([person(1, tag('大橋')), person(2, tag('大橋'))], { now: now + 9e8, until: until + 9e8 }).files, all = async () => [await rows('SELECT * FROM users'), await rows('SELECT * FROM enrollments'), await rows('SELECT * FROM flags')], before = await all();
  for (const k of ['1-clear-test.sql', '2-users.sql', '3-held.sql']) assert.throws(() => run(other[k]), k);
  assert.deepEqual(await all(), before); assert.equal((await one(other['check.sql'])).この回の印, 0);
  assert.equal((await one(none()['check.sql'])).保留の予定, 0);
});

test('切り戻しの一覧: 送信済みと、進めたのに記録が無い・失敗した・結果待ちの分を分ける。まだ動いていない人は出さない', async () => {
  const e = env(), run = (sql) => e.DB.raw.exec(sql), until = Date.parse('2027-01-06T09:00:00+09:00'), now = until + 3600e3, U = [1, 2, 3].map(id);
  const d = { contacts: U.map((u, i) => ({ id: `c${i}`, is_follow: true, profile_url: `https://x/image_${u}.png`, tags: [] })), rooms: Object.fromEntries(U.map((_, i) => [`c${i}`, [{ message_type: 'text', message_template_id: 'srOJix58YS', created_at: '2027/01/05 18:01:00' }]])) };
  const f = buildCutover(d, convertAll(d), { until, now }).files, t = now + 9e6; for (const k of ['1-clear-test.sql', '2-users.sql', '3-held.sql']) run(f[k]);
  run("UPDATE enrollments SET status='active'");
  const list = async () => (await e.DB.prepare(f['tried.sql']).all()).results.map((r) => Object.values(r).join()).sort();
  assert.deepEqual(await list(), ['0,,,,']);
  run(`UPDATE enrollments SET step=4 WHERE user_id<>'${U[2]}'`);
  run(`INSERT INTO events (user_id,kind,detail,at) VALUES ('${U[0]}','sent','44#3',${t}),('${U[0]}','sent','44#4',${t}),('${U[1]}','sent','44#4',${t}),('${U[2]}','error','33#1: timeout',${t}),('${U[2]}','sent','44#1',1)`);
  run(`INSERT INTO broadcasts (id,status,title,bubbles,target,created_at,updated_at) VALUES (9,'done','x','[]','all',1,${t})`); run(`INSERT INTO broadcast_recipients (broadcast_id,user_id,status) VALUES (9,'${U[0]}',3),(9,'${U[1]}',2)`);
  assert.deepEqual(await list(), [`${U[0]},44#3,送信済み`, `${U[0]},44#4,送信済み`, `${U[1]},44#4,送信済み`, `${U[0]},一斉配信 9,不明`, `${U[1]},44#3,不明`, `${U[2]},33#1: timeout,不明`].map((x) => `0,${x},`).sort());
  run(`INSERT INTO scenarios (id,rev,updated_at) VALUES ('44','x',${t})`); assert.ok((await list()).every((x) => x.startsWith('1,'))); // 編集されていれば、番号では決められない
});

test('確認用の SQL: 読むだけのものだけを通し、人の ID は画面に出さない', () => {
  const f = none(); for (const k of ['check.sql', 'tried.sql', 'moved.sql', 'state.sql']) assert.ok(readOnly(f[k]), k);
  for (const k of ['1-clear-test.sql', '3-held.sql', 'stop.sql']) assert.equal(readOnly(f[k]), null, k);
  for (const x of ['WITH a AS (SELECT 1) DELETE/**/FROM t', 'WITH a AS (SELECT 1) DELETE"t"', 'SELECT 1 -- x\n']) assert.equal(readOnly(x), null, x); for (const x of Object.values(SAVES)) assert.equal(readOnly(x), x);
  assert.equal(readOnly('-- 確かめる人はいません\n'), '');
  const s = summary([{ 編集されたシナリオ: 0, user_id: 'Uaaa', 内容: '44#3', 結果: '送信済み' }, { 編集されたシナリオ: 0, user_id: 'Ubbb', 内容: '44#3: timeout', 結果: '不明' }]);
  assert.deepEqual(s, { 編集されたシナリオ: 0, 行数: 2, 人数: 2, 内訳: { '送信済み 44#3': 1, '不明 44#3（失敗の記録）': 1 } });
  assert.equal(summary([{ 編集されたシナリオ: 0, user_id: null, 内容: null, 結果: null }]).行数, 0); assert.deepEqual(summary([{ 停止中: 1 }]), { 停止中: 1 });
});

test('増えた履歴のファイル: 前の分が欠けていれば止まり、理由を書いた分だけ通す。確かめられない部屋を控える', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lost-')), m = (content, at) => ({ message_type: 'text', content, reply_to: 1, created_at: at });
  const save = (rooms, unsure = []) => writeFileSync(join(dir, 'x.json'), JSON.stringify({ unsure, contacts: Object.keys(rooms).map((k, i) => ({ id: k, is_follow: true, profile_url: `https://x/image_${id(i + 1)}.png`, tags: [] })), rooms }));
  const go = (out, ...o) => spawnSync(process.execPath, ['scripts/import-proline.mjs', join(dir, 'x.json'), '--chunks', join(dir, out), '--prefix', 'p', ...o], { cwd: new URL('..', import.meta.url), encoding: 'utf8' }).status;
  const a = m('あ', '2027/01/01 10:00:00'), b = m('い', '2027/01/02 10:00:00');
  try {
    save({ a: [a, b] }); assert.equal(go('one'), 0);
    save({ a: [b], n: [a] }, ['a', 'n']); const after = ['--after', join(dir, 'one')], lost = join(dir, 'two-lost.json');
    assert.equal(go('two', ...after), 1); const l = JSON.parse(readFileSync(lost, 'utf8')); assert.equal(l.length, 1);
    assert.equal(go('two', ...after, '--accept-lost', lost), 1); // 理由がまだ無い
    // 増えた履歴が 0 件でも、アップロードは何もせず正常に終わる
    save({ a: [a, b] }); assert.equal(go('zero', ...after), 0); const up = spawnSync(process.execPath, ['scripts/import-proline.mjs', '--upload', join(dir, 'zero'), '--bucket', 'b', '--db', 'd', '--yes'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
    assert.equal(up.status, 0); assert.match(up.stdout, /増えた履歴はありません/); save({ a: [b], n: [a] }, ['a', 'n']);
    writeFileSync(lost, JSON.stringify([{ ...l[0], 理由: 'お客様が取り消した' }])); assert.equal(go('two', ...after, '--accept-lost', lost), 0);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'two', 'unsure.json'), 'utf8')), { 初めての部屋: ['n'], 前の分はある部屋: ['a'] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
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
    assert.equal(data.unsure.length, 3); assert.equal(c.users.length, 3); assert.equal(c.messages.length, 6); assert.equal(c.users[0].store, 'ohashi'); assert.equal(c.users[2].blocked, 1);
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
    broken = false; calls = 0; assert.deepEqual((await x.run()).問題, []); assert.equal(calls, 5); // 残りの1部屋（2回）と、友だちの一覧の読み直し（3回）
  });
  await browser(() => new Response('', { status: 401 }), async (x) => { await assert.rejects(x.run(), /ログインし直して/); });
});

test('書き出し: 欠けたまま終わったとみなさない（同じページの反復・総件数の不一致・空の応答・ログイン画面・途中の新着）', async () => {
  const page = (l, p, o = {}) => Response.json({ chats: { data: l.slice(p - 1, p), current_page: p, last_page: l.length, total: l.length, ...o } });
  const three = [0, 1, 2].map((i) => ({ message_type: 'text', content: `m${i}`, message_template_id: 'x', created_at: `2027/01/01 0${i}:00:00` }));
  const rooms = (f) => { const ok = site(); return (u) => (u.pathname.includes('/room/') ? f(Number(u.searchParams.get('page')), u) : ok(u)); };
  const issues = async (h) => { let r; await browser(h, async (x) => { r = [(await x.run()).問題.join(), x.check().問題.length, x.state]; }); return r; };
  assert.equal((await issues(rooms((p) => page(three, p))))[0], '');
  for (const f of [
    (p) => page(three, Math.min(p, 2), { current_page: p }), // 途中から同じページが返る
    (p) => page(three, p, { total: 5 }), // 総件数に足りない
    (p) => (p === 2 ? page([], 1, { last_page: 3, total: 3, current_page: 2 }) : page(three, p)), // 途中のページが空
    (p) => page(three, 1, { total: undefined, current_page: undefined }), // 最後のページは3なのに、いつも1ページ目が返る
    (p) => Response.json({ data: p <= 3 ? [three[p - 1]] : [] }), // ページの情報が無いのに、2ページ以上ある
    (p) => Response.json({ data: p === 3 ? [three[1]] : p < 3 ? [three[p - 1]] : [] }), // 総件数が無く、2ページ目より後で反復
  ]) assert.match((await issues(rooms(f)))[0], /履歴を読めていない人が 3 人/);
  assert.match((await issues(rooms(() => Response.json({ data: [] }))))[0], /履歴が 0 件/);
  await browser(rooms(() => new Response('<html>login</html>')), async (x) => { await assert.rejects(x.run(), /ログインが切れて/); });
  assert.match((await issues(rooms(() => Response.json({ data: Array.from({ length: 20 }, (_, i) => ({ ...three[0], content: `${i}` })) }))))[0], /20 件ちょうどの部屋が 3 つ/); // 上限で切れている疑い
  // 読んでいる間に友だちが増えたら、その人の履歴も読む
  let added = false; const base = site(), list = () => [...contacts, ...(added ? [{ ...contacts[0], id: 'c4', profile_url: `https://x/image_${id(4)}.png` }] : [])];
  await browser((u) => {
    const p = Number(u.searchParams.get('page'));
    if (u.pathname.includes('/contact/')) return Response.json({ data: list().slice((p - 1) * 2, p * 2) });
    added = true; return base(u);
  }, async (x) => { const r = await x.run(); assert.deepEqual(r.問題, []); assert.equal(r.件数.友だち, 4); assert.ok(x.state.rooms.c4.length); });
});

test('書き出し: 変わった人の読み直しに失敗したら、続きから実行しても古い履歴のまま「問題なし」にしない', async () => {
  let lists = 0, broken = true, reads = 0; const base = site();
  await browser((u) => {
    if (u.pathname.includes('/contact/')) { const p = Number(u.searchParams.get('page')); if (p === 1) lists++; return Response.json({ data: contacts.map((c) => (c.id === 'c1' && lists > 1 ? { ...c, social_tags: [{ name: '博多' }] } : c)).slice((p - 1) * 2, p * 2) }); }
    if (u.pathname.includes('/c1/') && lists > 1) { reads++; if (broken) return new Response('', { status: 500 }); }
    return base(u);
  }, async (x) => {
    assert.match((await x.run()).問題.join(), /履歴を読めていない人が 1 人/); assert.ok(!x.state.rooms.c1);
    broken = false; reads = 0; assert.deepEqual((await x.run()).問題, []); assert.ok(reads); assert.ok(x.state.rooms.c1.length);
  });
});

test('増えた履歴: 同じ秒に後から増え、並びも変わっていても、増えた1件だけを新しい番号で入れる。前の分が見つからなければ数える', () => {
  const row = (body, n, o = {}) => ({ user_id: 'U1', direction: 'in', kind: 'text', body, media_url: null, at: 1000, ext_id: `proline:c:1000:${n}`, ...o }), prev = (l) => l.map((m) => IMPORT_COLS.map((k) => m[k]));
  const old = [row('あ', 0), row('い', 1)];
  const r = freshMessages([row('新', 0), row('い', 1), row('あ', 2), row('別の秒', 0, { ext_id: 'proline:c:2000:0' })], prev(old));
  assert.deepEqual(r.fresh.map((m) => [m.body, m.ext_id]), [['新', 'proline:c:1000:2'], ['別の秒', 'proline:c:2000:0']]); assert.deepEqual(r.lost, []);
  assert.deepEqual(freshMessages([row('い', 0), row('あ', 1)], prev(old)), { fresh: [], lost: [], moved: [] }); // 並びだけが変わった
  assert.deepEqual(freshMessages([row('あ', 0), row('あ', 1), row('い', 2)], prev(old)).fresh.map((m) => m.ext_id), ['proline:c:1000:2']); // 同じ文がもう1件
  const swap = freshMessages([row('あ', 0), row('新', 1)], prev(old)); assert.deepEqual([swap.fresh.map((m) => m.body), swap.lost], [['新'], ['proline:c:1000:1']]); // 件数が同じでも、入れ替わりに気づく
  assert.equal(freshMessages([], prev(old)).lost.length, 2); // 書き出しの欠け
  const card = (body) => row(body, 0, { kind: 'template' }); assert.deepEqual(freshMessages([card('中身あり')], prev([card('補足なし')])), { fresh: [], lost: [], moved: [] });
  assert.deepEqual(freshMessages([row('あ', 0, { user_id: 'U2' }), row('い', 1, { user_id: 'U2' })], prev(old)).moved, [{ id: 'c', before: 'U1', after: 'U2' }]); // 名前で結び付けた相手が変わった
  { const a = row('あ', 0), b = row('い', 0, { user_id: 'U2', at: 2000, ext_id: 'proline:c:2000:0' }), now = [{ ...a, user_id: 'U2' }, b]; for (const p of [[a, b], [b, a]]) assert.deepEqual(freshMessages(now, prev(p)).moved, [{ id: 'c', before: 'U1', after: 'U2' }]); } // 前の分に 2 つの ID が混ざっても、順番で変わらない
  const stamp = (n) => row(`s${n}`, 0, { kind: 'sticker' }); assert.equal(freshMessages([stamp(2)], prev([stamp(1)])).fresh.length, 1);
});

test('取り込みの照合: 未登録・余分・待ち・失敗・件数ちがいを分けて数え、全部そろったときだけ完了にする', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-'));
  const check = (rows) => {
    writeFileSync(join(dir, 'rows.json'), JSON.stringify([{ results: rows }]));
    const r = spawnSync(process.execPath, ['scripts/check-import.mjs', join(dir, 'rows.json'), dir], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
    return [r.status, JSON.parse(r.stdout)];
  };
  const a = { key: 'a', n: 2, status: 'done', inserted: 2 }, b = { key: 'b', n: 3, status: 'done', inserted: 3 };
  try {
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify([{ key: 'a', n: 2 }, { key: 'b', n: 3 }]));
    assert.deepEqual([check([a, b])[0], check([a, b])[1].判定], [0, '完了']);
    for (const [rows, k] of [[[a], '登録されていないファイル'], [[a, b, { ...a, key: 'c' }], '予定にないファイル'], [[a, { ...b, n: 4 }], '件数の登録がちがうファイル'], [[a, { ...b, status: 'pending', inserted: null }], '待ち'], [[a, b, b], '同じ名前が重なっているファイル'], [[a, { ...b, status: 'x' }], '知らない状態'],
      [[a, { ...b, status: 'error', inserted: null }], '失敗'], [[a, { ...b, inserted: null }], '入った件数の記録がないファイル'], [[a, { ...b, inserted: 1 }], '入った件数が予定とちがうファイル']]) {
      const [status, out] = check(rows); assert.equal(status, 1, k); assert.equal(out[k], 1, k);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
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
