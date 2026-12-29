import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RICH_MENUS } from '../src/config/richmenus.js';
import { fakeD1 } from './fakedb.js';
import { Engine, SCENARIOS } from '../src/engine.js';
import { convertAll } from '../scripts/lib/proline.mjs';
import { resumePoints, TEMPLATES } from '../scripts/lib/resume.mjs';
import { buildCutover } from '../scripts/lib/cutover.mjs';
import { readOnly } from '../scripts/lib/d1check.mjs';
import { bulkGroups, keyById, menuUsers } from '../scripts/lib/menus.mjs';
import { inbox } from '../src/messages.js';
import { waiting } from '../src/extras.js';

const jst = (s) => Date.parse(`${s}:00+09:00`), STOP = jst('2027-01-06T09:00');
const sent = (s, i, at) => ({ id: at, message_type: 'text', message_template_id: TEMPLATES[s][i], created_at: at });
const said = (content, at) => ({ id: at, message_type: 'text', content, reply_to: 1, created_at: at });
const pts = (room) => resumePoints(room, STOP).map((p) => [p.scenario, p.step, p.next_at]);

test('再開位置: テンプレートの対応は、全シナリオの全ステップにある', () => {
  assert.deepEqual(Object.keys(TEMPLATES).sort(), Object.keys(SCENARIOS).sort());
  for (const [s, sc] of Object.entries(SCENARIOS)) assert.equal(TEMPLATES[s].length, sc.steps.length, s);
  const all = Object.values(TEMPLATES).flat(); assert.equal(new Set(all).size, all.length);
});

test('再開位置: 次に送る番号と時刻を決め、止まったもの・終わったものは再開しない', () => {
  assert.deepEqual(pts([sent(44, 0, '2027/01/05 18:01:00')]), [['44', 1, jst('2027-01-06T18:00')]]);
  assert.deepEqual(pts([sent(44, 0, '2026/12/20 18:01:00')]), []); // 予定を過ぎても次が来ていない
  assert.deepEqual(pts([sent(44, 18, '2027/01/05 18:01:00')]), []); // 最後まで送り終えた
  assert.deepEqual(pts([sent(21, 3, '2027/01/04 17:50:00')]), [['21', 4, jst('2027-01-11T18:00')]]); // 末尾 → 次のシナリオへ
  assert.deepEqual(pts([sent(4, 0, '2027/01/05 18:01:00'), sent(26, 0, '2027/01/05 19:00:00')]).map((p) => p[0]), ['26']); // 回答で4は止まる
  assert.deepEqual(pts([sent(44, 0, '2027/01/06 12:00:00')]), []); // 配信停止より後は見ない
  assert.deepEqual(pts([said('#入会特典クーポン', '2027/01/05 12:00:00')]), [['30', 0, jst('2027-01-08T17:00')]]);
  assert.deepEqual(pts([sent(53, 0, '2026/12/30 12:50:00')]), [['53', 1, jst('2027-01-06T22:00')]]);
});

const U = (n) => `U${String(n).padStart(32, '0')}`, pic = (n) => `https://autolinejp.s3.amazonaws.com/x/image_${U(n)}.jpg`;
const data = { contacts: [
  { id: 'a', displayName: "O'A", is_follow: true, profile_url: pic(1), tags: [{ name: '大橋' }, { name: 'メンバー' }] },
  { id: 'b', displayName: 'B', is_follow: true, profile_url: pic(2), tags: [{ name: '見込み客' }] },
  { id: 'c', displayName: 'C', is_follow: false, profile_url: pic(3), tags: [] },
  { id: 'd', displayName: 'D', is_follow: true, profile_url: '', tags: [] }],
rooms: Object.fromEntries(['a', 'b', 'c', 'd'].map((k) => [k, [sent(44, 0, '2027/01/05 18:01:00')]])) };

test('切替: テスト用データだけを消し、保留のままでは送らず、開始後に1回だけ送る。二度流しても増えない', async () => {
  const DB = fakeD1(), pushed = []; const line = { calls: 0, push: async (to) => pushed.push(to), linkMenu: async () => {} };
  let now = STOP - 3600e3; const e = new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, line, () => now);
  await e.upsertUser('Utest', { display_name: 'テスト' }); await e.enroll('Utest', '21'); await e.applyActions('Utest', { tagsAdd: ['大橋'] }); await e.record(['Utest'], [{ type: 'text', text: 'x' }], 'chat');
  await DB.prepare("INSERT INTO messages (user_id,direction,kind,body,source,at,read,ext_id) VALUES (?,'in','text','前の履歴','proline',1,1,'p')").bind(U(1)).run();
  const c = buildCutover(data, convertAll(data), { until: STOP, menus: { [U(2)]: 'prospect_join', [U(1)]: '知らない' }, now: STOP + 3600e3 });
  assert.equal(c.noId, 1); now = STOP + 2 * 3600e3;
  const run = (f) => DB.raw.exec(c.files[f]);
  for (let i = 0; i < 2; i++) for (const f of ['1-clear-test.sql', '2-users.sql', '3-held.sql']) run(f);
  const q = async (s) => (await DB.prepare(s).all()).results;
  assert.deepEqual((await q('SELECT user_id, rich_menu, blocked FROM users ORDER BY user_id')).map((u) => Object.values(u)), [[U(1), 'store_ohashi', 0], [U(2), 'prospect_join', 0], [U(3), 'prospect_trial', 1]]);
  assert.deepEqual((await q('SELECT user_id, scenario, step, status FROM enrollments ORDER BY user_id')).map((x) => Object.values(x)), [[U(1), '44', 1, 'held'], [U(2), '44', 1, 'held']]);
  assert.equal((await q('SELECT * FROM messages')).length, 1); assert.equal((await inbox(DB, { limit: 5, offset: 0 })).length, 1);
  now = jst('2027-01-06T18:02'); await e.processDue(); assert.equal(pushed.length, 0);
  await e.enroll(U(1), '44'); assert.equal((await q('SELECT * FROM enrollments')).length, 2); // 保留中は二重登録しない
  await e.stopScenario(U(2), '44');
  const last = buildCutover(data, convertAll(data), { until: STOP, menus: { [U(2)]: 'prospect_join', [U(1)]: '知らない' }, now: now + 1, first: { now: c.run, held: c.held, state: c.state } }).files;
  DB.raw.exec(last['last-users.sql']); DB.raw.exec(last['4-start.sql']); await e.processDue(); await e.processDue(); assert.deepEqual(pushed, [U(1)]);
  run('stop.sql'); now += 30 * 86400e3; await e.processDue(); assert.equal(pushed.length, 1);
  await e.upsertUser(U(9), { display_name: '切替後の人' }); run('1-clear-test.sql'); assert.equal((await q('SELECT * FROM users')).length, 4);
});

test('切替: 店舗を決められない会員は、表示中の店舗メニューから決める', () => {
  const d = { contacts: [{ ...data.contacts[0], tags: ['大橋', '博多', 'メンバー'].map((name) => ({ name })) }], rooms: {} };
  const c = buildCutover(d, convertAll(d), { until: STOP, menus: { [U(1)]: 'store_hakata' }, now: STOP });
  assert.deepEqual([c.users[0].store, c.users[0].rich_menu], ['hakata', 'store_hakata']); assert.match(c.files['2-users.sql'], /'博多'/); assert.doesNotMatch(c.files['2-users.sql'], /'大橋'/);
});

test('メニュー: 表示中のメニューを見分け、500人ずつに分け、IDのないキーは報告する', () => {
  const m = (richMenuId, chatBarText, text, name = 'x') => ({ richMenuId, chatBarText, name, areas: [{ action: { text } }] });
  assert.deepEqual(keyById([m('r1', '▲アンカレッジメニュー▲', '#入会特典クーポン'), m('r2', '▲アンカレッジメニュー▲', '#無料体験クーポン'), m('r3', '▲アンカレッジ大橋メニュー▲', ''), m('r4', '▲アンカレッジ大橋メニュー▲', '', 'crm-store_ohashi')]), { r1: 'prospect_join', r2: 'prospect_trial', r3: 'store_ohashi' });
  const users = Object.fromEntries(Array.from({ length: 1201 }, (_, i) => [`U${i}`, i < 1200 ? 'a' : 'b']));
  const r = bulkGroups(users, { a: 'ra' }); assert.deepEqual(r.groups.map((g) => g[1].length), [500, 500, 200]); assert.deepEqual(r.missing, { b: 1 });
});

test('メニューの一括切り替え: D1 から書き出した今のメニューを使い、形が違うファイルは断る', () => {
  assert.deepEqual(menuUsers([{ results: [{ user_id: 'U1', rich_menu: 'a' }] }]), { U1: 'a' });
  for (const x of [{ U1: 'a' }, [], [{ results: [] }], [{ results: [{ user_id: 'U1', rich_menu: null }] }]]) assert.equal(menuUsers(x), null);
});

test('メニューの切り替えと切り戻し: 違う人だけを切り替え、戻すときは朝の控えにいない人と「既定なし」も元どおりにする', () => {
  const dir = mkdtempSync(join(tmpdir(), 'menus-')), w = (f, x) => { writeFileSync(join(dir, f), typeof x === 'string' ? x : JSON.stringify(x)); return join(dir, f); };
  // LINE への通信は偽物。a は合っている、b は違う、c は控えのあとの友だち（CRM のメニュー）、d は控えのあとにプロラインがメニューを付けた友だち
  const mock = w('mock.mjs', `import { appendFileSync } from 'node:fs'; globalThis.setTimeout = (f) => queueMicrotask(f);
    const now = { a: 'richmenu-1', b: 'richmenu-2', c: 'richmenu-1', d: 'richmenu-9' }; let def = process.env.DEF || 'richmenu-5', asked = 0, bad = 1;
    globalThis.fetch = async (u, o = {}) => { const p = String(u).replace('https://api.line.me/v2/bot/', ''), m = o.method || 'GET'; if (m !== 'GET') appendFileSync(${JSON.stringify(join(dir, 'log'))}, m + ' ' + p + ' ' + (o.body || '') + '\\n');
      const j = (b, status = 200) => Response.json(b, { status }); if (p === 'info') return j({ basicId: '@bqy7929t', premiumId: '@anchoragekick' });
      if (p.startsWith('followers')) return j({ userIds: process.env.GROW ? [...'abcdefghijklmnop'].slice(0, ++asked) : process.env.GONE ? ['a', 'd'] : ['a', 'b', 'c', 'd'] }); if (process.env.FLAKY && p === 'user/a/richmenu' && bad-- > 0) return j({}, 400); if (p === 'richmenu/list') return j({ richmenus: [{ richMenuId: 'richmenu-1', name: 'crm-x' }, { richMenuId: 'richmenu-9', name: 'pl' }] }); if (p.startsWith('richmenu/bulk/link')) { for (const x of JSON.parse(o.body).userIds) now[x] = JSON.parse(o.body).richMenuId; return j({}, 202); }
      if (p.startsWith('richmenu/bulk')) { if (!process.env.STUCK) for (const x of JSON.parse(o.body).userIds) now[x] = null; return j({}, 202); }
      if (p.startsWith('user/all/richmenu')) { if (m === 'POST') def = p.split('/').at(-1); if (m === 'DELETE') def = null; return def ? j({ richMenuId: def }) : j({}, 404); } if (/^user\\/\\w\\/richmenu/.test(p)) return now[p[5]] ? j({ richMenuId: now[p[5]] }) : j({}, 404); return j({}); };`);
  const token = w('t.json', { LINE_SOURCE_ACCESS_TOKEN: 'x' }), keys = Object.keys(RICH_MENUS);
  const go = (...a) => { const want = process.env.STUCK ? 1 : 0; w('log', ''); const r = spawnSync(process.execPath, ['--import', pathToFileURL(mock).href, 'scripts/link-menus.mjs', a[0], token, ...a.slice(1), '--yes'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' }); assert.equal(r.status, want, r.stdout + r.stderr); return readFileSync(join(dir, 'log'), 'utf8').trim().split('\n'); };
  try {
    const ids = w('ids.sql', keys.map((k, i) => `INSERT INTO richmenus (key, rich_menu_id) VALUES ('${k}', 'richmenu-${i + 1}');`).join('\n'));
    assert.deepEqual(go('--apply', '--users', w('u.json', [{ results: ['a', 'b'].map((user_id) => ({ user_id, rich_menu: keys[0] })) }]), '--ids', ids)[0], 'POST richmenu/bulk/link {"richMenuId":"richmenu-1","userIds":["b"]}');
    assert.deepEqual(go('--rollback', '--original', w('o.json', { default: null, users: { a: 'richmenu-9', b: null } })), ['POST richmenu/bulk/link {"richMenuId":"richmenu-9","userIds":["a"]}', 'POST richmenu/bulk/unlink {"userIds":["b","c"]}', 'DELETE user/all/richmenu']);
    // 直す人だけの小さな控えで流し直す: b だけを付け直し、プロラインのメニューの d には触らない（CRM のメニューが残っている a・c は外す）
    assert.deepEqual(go('--rollback', '--original', w('few.json', { default: 'richmenu-5', users: { b: 'richmenu-9' } })), ['POST richmenu/bulk/link {"richMenuId":"richmenu-9","userIds":["b"]}', 'POST richmenu/bulk/unlink {"userIds":["a","c"]}', 'POST user/all/richmenu/richmenu-5']);
    // 切り替えのあとの確認は読むだけ。違う人が残れば失敗、その人がブロックしていれば成功
    const chk = (env) => { w('log', ''); const r = spawnSync(process.execPath, ['--import', pathToFileURL(mock).href, 'scripts/link-menus.mjs', '--apply', token, '--users', join(dir, 'u.json'), '--ids', ids, '--check'], { cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { ...process.env, ...env } }); assert.equal(readFileSync(join(dir, 'log'), 'utf8'), ''); return r.status; };
    assert.deepEqual([chk({}), chk({ GONE: '1' }), chk({ GONE: '1', DEF: 'richmenu-9' })], [1, 0, 1]); // 既定のメニューが違うときも失敗
    for (const a of [['--rollback', token, '--original', join(dir, 'o.json')], ['--apply', token, '--users', join(dir, 'u.json'), '--ids', ids]]) { w('log', ''); assert.equal(spawnSync(process.execPath, ['--import', pathToFileURL(mock).href, 'scripts/link-menus.mjs', ...a, '--check', '--yes'], { cwd: new URL('..', import.meta.url) }).status, 1); assert.equal(readFileSync(join(dir, 'log'), 'utf8'), ''); } // --yes と一緒なら、何も書き込まない
    process.env.GONE = '1'; process.env.STUCK = '1'; const g = spawnSync(process.execPath, ['--import', pathToFileURL(mock).href, 'scripts/link-menus.mjs', '--rollback', token, '--original', join(dir, 'o.json'), '--yes'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' }); delete process.env.GONE;
    assert.equal(g.status, 0, g.stdout + g.stderr); assert.match(g.stdout, /"外れていない人":1,"うち今も友だちの人":0/); // 残ったのがブロックした人だけなら、成功
    process.env.STUCK = '1'; go('--rollback', '--original', join(dir, 'o.json')); // 受け付けられても外れていなければ、失敗にする
    // 控え: 1 人が一度読めなくても読み直す。友だちが増え続けて読み終わらないときは、作らない
    const read = (k, out) => { const r = spawnSync(process.execPath, ['--import', pathToFileURL(mock).href, 'scripts/link-menus.mjs', '--read', token, '--out', join(dir, out)], { cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { ...process.env, [k]: '1' } }); return [r.status, existsSync(join(dir, out, 'original.json'))]; };
    assert.deepEqual(read('FLAKY', 'm1'), [0, true]); assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, 'm1', 'original.json'), 'utf8')).users).sort(), ['a', 'b', 'c', 'd']);
    assert.deepEqual(read('GROW', 'm2'), [1, false]);
  } finally { delete process.env.STUCK; rmSync(dir, { recursive: true, force: true }); }
});

test('再開位置: 止める作業の間に予定が来た人は、「止まっている」とみなさない', () => {
  const room = [sent('53', 0, '2026-12-30T08:40')], start = jst('2027-01-06T08:20'), end = jst('2027-01-06T09:15'); // 53 番の 2 通目の予定は 08:40
  assert.deepEqual(resumePoints(room, end), []); assert.equal(resumePoints(room, end, start).length, 1);
  assert.deepEqual(resumePoints([sent('53', 0, '2026-12-30T07:40')], end, start), []); // 止め始める前から過ぎていた人は、これまでどおり外す
});

test('確かめる人の一覧: 前の日の 17:30 からのボタン・申込みと、止めている間の友だち追加を漏らさない', () => {
  const from = jst('2027-01-06T08:20'), until = jst('2027-01-06T09:00'), m = (created_at, o = {}) => ({ message_type: 'text', content: 'x', created_at, ...o }), i = { reply_to: 1 };
  const old = sent(44, 0, '2027/01/05 18:01:00'), rooms = {
    a: [old, m('2027/01/06 08:45:00', i)], b: [m('2027/01/06 08:45:00', i)], // 止めている間の申込みと、友だち追加
    c: [old, m('2027/01/06 07:00:00')], d: [old, m('2027/01/05 17:29:59', i)], // 朝にボタンを押し、答えだけが残る人。前の日の人は出さない
    e: [sent(44, 0, '2027/01/06 08:30:00')], f: [old, m('2027/01/05 17:30:00', i)] }; // シナリオの通だけの人は、再開位置で分かる
  const d = { contacts: Object.keys(rooms).map((id, n) => ({ id, displayName: id, is_follow: true, profile_url: pic(n + 1), tags: [] })), rooms };
  assert.deepEqual(buildCutover(d, convertAll(d), { until, from, now: until + 1 }).late.map((x) => [x.id, x.新しい友だち, x.止め始める前だけ, x.プロラインからの予定]), [['a', false, false, '44'], ['b', true, false, ''], ['c', false, true, '44'], ['f', false, true, '44']]);
});

test('シナリオの登録: 確かめてから登録するまでの間に切替の SQL が保留を入れても、二重にならない', async () => {
  const DB = fakeD1(), e = new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, { calls: 0, push: async () => {}, linkMenu: async () => {} });
  await e.upsertUser(U(1), {});
  let n = 0;
  await e.enroll(U(1), '33'); e.db.batch = ((b) => (l) => { if (!n++) DB.raw.exec(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('${U(1)}','40',0,1,'held',1)`); return b(l); })(e.db.batch.bind(e.db));
  assert.equal(await e.enroll(U(1), '40'), true); assert.equal(n, 1);
  assert.deepEqual((await DB.prepare('SELECT scenario, status FROM enrollments ORDER BY scenario').all()).results.map((x) => Object.values(x)), [['33', 'active'], ['40', 'held']]); // 登録しなかったので、33 番も止めない
  await e.stopScenario(U(1), '40'); await e.enroll(U(1), '40');
  assert.deepEqual((await DB.prepare("SELECT scenario FROM enrollments WHERE status='active'").all()).results.map((x) => x.scenario), ['40']);
});

test('d1-check --save: SQL を書き忘れたときも、前の結果を残さない', () => {
  const dir = mkdtempSync(join(tmpdir(), 'save-')), f = join(dir, 'scenarios.json'), g = join(dir, 'original.json'); writeFileSync(f, '[]'); writeFileSync(g, '[]');
  try { assert.equal(spawnSync(process.execPath, ['scripts/d1-check.mjs', '--save', f], { cwd: new URL('..', import.meta.url) }).status, 1); assert.ok(!existsSync(f));
    assert.equal(spawnSync(process.execPath, ['scripts/d1-check.mjs', '--save', g, 'x'], { cwd: new URL('..', import.meta.url) }).status, 1); assert.ok(existsSync(g)); } // 控えなど、ほかの JSON は消さない
  finally { rmSync(dir, { recursive: true, force: true }); }
});

test('再開位置: 44 番が始まる前に止めた人（4 番などが届いてから 10 分以内）にも、44 番を入れる', () => {
  const from = jst('2027-01-06T08:20'), until = jst('2027-01-06T09:00'), p = (...room) => resumePoints(room, until, from).filter((x) => x.scenario === '44');
  for (const s of ['4', '35', '36', '38', '39']) assert.deepEqual(p(sent(s, 0, '2027-01-06T08:32')), [{ scenario: '44', step: 0, next_at: jst('2027-01-06T08:42') }]);
  assert.deepEqual(p(sent('4', 0, '2027-01-05T08:32')), []); // 前から始まっていない人には足さない
  assert.deepEqual(p(sent('4', 0, '2027-01-06T08:12'), sent('44', 0, '2027-01-06T08:22')).map((x) => x.step), [1]); // 始まっていれば続きから
  assert.deepEqual(p(sent('44', 3, '2027-01-05T18:00'), sent('4', 0, '2027-01-06T08:32')).map((x) => x.step), [4]);
});

test('確かめる人の一覧: 同じものが 50 人以上に出た一斉配信は、動きに数えず、数を知らせる', () => {
  const until = jst('2027-01-06T09:00'), rooms = Object.fromEntries(Array.from({ length: 50 }, (_, n) => [`c${n}`, [sent(44, 0, '2027/01/05 18:01:00'), { message_type: 'text', content: 'お知らせ', created_at: '2027/01/05 19:00:00' }]]));
  rooms.c7.push({ message_type: 'text', content: '質問', reply_to: 1, created_at: '2027/01/05 19:30:00' });
  const d = { contacts: Object.keys(rooms).map((id, n) => ({ id, displayName: id, is_follow: true, profile_url: pic(n + 1), tags: [] })), rooms }, c = buildCutover(d, convertAll(d), { until, now: until + 1 });
  assert.deepEqual([c.late.map((x) => x.id), c.mass], [['c7'], [50]]);
  for (const l of Object.values(rooms)) l[1].content = 'A、回答ありがとうございます'; const b = buildCutover(d, convertAll(d), { until, now: until + 1 }); assert.deepEqual([b.late.length, b.mass], [50, []]); // ボタンへの答えは除かない
});

test('入会完了: 店舗やアクティブの質問に答えていない人にも、見込み客向けの配信を続けない', async () => {
  for (const [q, done] of [['25', '40'], ['26', '37'], ['25', '41'], ['26', '42']]) {
    assert.deepEqual(resumePoints([sent(q, 0, '2027-01-05T12:00'), sent(done, 0, '2027-01-06T08:30')], STOP).map((p) => p.scenario), [done]);
    const DB = fakeD1(), e = new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, { calls: 0, push: async () => {}, linkMenu: async () => {} });
    await e.upsertUser(U(1), {}); await e.enroll(U(1), q); await e.enroll(U(1), done);
    assert.deepEqual((await DB.prepare("SELECT scenario FROM enrollments WHERE status='active'").all()).results.map((x) => x.scenario), [done]);
  }
  // 配信を止めている間に大橋などの申込をして、別の店舗に入会した人にも、申込フォームは送らない
  for (const form of ['35', '36', '38', '39']) for (const done of ['37', '40', '41', '42']) {
    const DB = fakeD1(), e = new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, { calls: 0, push: async () => {}, linkMenu: async () => {} });
    await e.upsertUser(U(1), {}); await e.enroll(U(1), form); await e.enroll(U(1), done);
    assert.deepEqual((await DB.prepare("SELECT scenario FROM enrollments WHERE status='active'").all()).results.map((x) => x.scenario), [done]);
  }
});

test('再開位置: まだ始まっていない人は、画面で先頭に足した通から始める', () => {
  const d = { contacts: [data.contacts[0]], rooms: { a: [sent('4', 0, '2027-01-06T08:55')] } }, sc = SCENARIOS['44'], steps = [{ after: { d: 1, at: '18:00' }, messages: [{ type: 'text', text: '足した通' }] }, ...sc.steps.map((s, base) => ({ ...s, base }))];
  const c = buildCutover(d, convertAll(d), { until: STOP, now: STOP + 1, scenarios: [{ id: '44', enabled: 1, rev: 1, data: JSON.stringify({ name: sc.name, start: sc.start, steps }) }] });
  assert.equal(c.held.find((h) => h.scenario === '44').step, 0);
});

test('切替のあと: プロラインの古いボタンには「使えない」と返し、未返信と通知に出す。切り戻しの一覧にも出る', async () => {
  const DB = fakeD1(), said = [], pushed = [], line = { calls: 0, reply: async (_, m) => said.push(m[0].text), push: async (to) => pushed.push(to), linkMenu: async () => {}, profile: async () => ({ displayName: 'A' }) };
  let now = STOP; const e = new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, line, () => now), ev = (type, o) => e.handleEvent({ type, source: { userId: U(1) }, replyToken: 'r', timestamp: now, ...o });
  await e.upsertUser(U(9), { notify: 1 }); await e.upsertUser(U(2), {}); await ev('message', { message: { id: '1', type: 'text', text: '前' } }); pushed.length = 0;
  const c = buildCutover(data, convertAll(data), { until: STOP, now: STOP + 1000 }); now = STOP + 60 * 60e3; said.length = 0;
  await e.handleEvent({ type: 'follow', source: { userId: U(5) }, replyToken: 'r' });
  await ev('postback', { webhookEventId: 'w1', postback: { data: 'action=x&id=1' } }); now += 1000; await ev('postback', { webhookEventId: 'w3', postback: { data: 'action=x&id=2' } }); // 続けて押しても、案内は 1 回
  await ev('postback', { webhookEventId: 'w2', postback: { data: 'richmenu', params: { newRichMenuAliasId: 'a', status: 'SUCCESS' } } }); // CRM のタブは会話ではない
  assert.equal(said.length, 1); assert.match(said[0], /使えなくなりました/); assert.deepEqual(pushed, [U(9)]);
  await DB.prepare('UPDATE users SET notified_at=NULL WHERE user_id=?').bind(U(1)).run(); await ev('postback', { webhookEventId: 'w4', postback: { data: 'action=x&id=2' } }); assert.equal(said.length, 1); assert.deepEqual(pushed, [U(9), U(9)]); // スタッフが対応したあとの別の答えは、案内は出さずに通知する
  await DB.prepare("INSERT INTO scheduled_messages (user_id,text,send_at,status,created_at) VALUES (?,'予約',?,'waiting',?)").bind(U(6), now + 9e6, now).run();
  assert.deepEqual((await waiting(DB, now)).map((x) => [x.user_id, x.body]), [[U(1), '［前のボタン］action=x&id=2']]);
  const rows = (await DB.prepare(c.files['moved.sql']).all()).results.map((x) => [x.user_id, x.理由, x.内容]);
  assert.deepEqual(rows, [[U(1), 'メッセージ', '［前のボタン］action=x&id=1'], [U(1), 'CRMの自動返信', said[0]], [U(1), 'メッセージ', '［前のボタン］action=x&id=2'], [U(1), 'メッセージ', '［前のボタン］action=x&id=2'], [U(5), '友だち追加', ''], [U(5), '始まったシナリオ', '1'], [U(6), '残っている予約返信（atは送る予定）', '予約']]);
});

test('停止中に友だち追加して入会した人: 再開しても、会員有無の質問と見込み客のメニューに戻らない。切り戻しの一覧に、止めたシナリオが出る', async () => {
  for (const done of ['40', '37', '41', '42']) {
    const DB = fakeD1(), pushed = [], line = { calls: 0, reply: async () => {}, push: async (_, m) => pushed.push(m[0].text), linkMenu: async () => {}, profile: async () => ({ displayName: 'A' }) };
    let now = STOP + 3600e3; const e = new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, line, () => now), c = buildCutover(data, convertAll(data), { until: STOP, now: STOP + 1000 });
    await DB.prepare("INSERT OR REPLACE INTO flags (name,value) VALUES ('delivery','stop')").run();
    await e.handleEvent({ type: 'follow', source: { userId: U(5) }, replyToken: 'r' }); await e.enroll(U(5), done);
    assert.deepEqual((await DB.prepare(c.files['state.sql']).all()).results.map((x) => [x.user_id, x.理由, x.プロラインですること.replace(/ .* を/, ' を')]), [[U(5), '外す', '1番 あいさつ'], [U(5), '外して続きから', `${done}番 を外して、1通目から`]]);
    await DB.prepare("DELETE FROM flags WHERE name='delivery'").run();
    for (let i = 0; i < 6; i++) { now += 3600e3; line.calls = 0; await new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, line, () => now).processDue(); } // 定期実行は毎回作り直す
    const u = await e.getUser(U(5)); assert.equal(u.member, 1); assert.match(u.rich_menu, /^store_/);
    assert.deepEqual((await DB.prepare("SELECT DISTINCT scenario FROM enrollments WHERE status<>'cancelled' ORDER BY scenario").all()).results.map((x) => x.scenario), ['21', done]);
  }
});

test('切り戻しの今の位置: 朝のままの人は出さず、送った人・同時に進む人・次へ移る人・止めた人・不明を、そのまま続きにする', async () => {
  const DB = fakeD1(), c = buildCutover(data, convertAll(data), { until: STOP, now: STOP + 1000 }), run = (s) => DB.raw.exec(s), t = STOP + 7200e3;
  for (const k of ['1-clear-test.sql', '2-users.sql', '3-held.sql']) run(c.files[k]); run("UPDATE enrollments SET status='active'");
  const list = async () => (await DB.prepare(c.files['state.sql']).all()).results; assert.deepEqual(await list(), []);
  const e = new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, { calls: 0, push: async () => {}, linkMenu: async () => {} }, () => t), add = (u, s, step, status = 'active') => run(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('${U(u)}','${s}',${step},${t},'${status}',${t})`);
  for (const u of [5, 6, 7, 8]) await e.upsertUser(U(u), { display_name: `n${u}` });
  add(5, '1', 0); add(5, '53', 1); run(`INSERT INTO events (user_id,kind,detail,at) VALUES ('${U(5)}','sent','53#1',${t})`); // 同時に 2 つ
  add(6, '4', 0, 'cancelled'); add(6, '26', 1); // 送り終えて次へ移る。1 通目の記録が無い
  add(7, '4', 1, 'done'); add(7, '33', 0); add(8, '44', 19); await e.upsertUser(U(8), { blocked: 1 });
  await e.upsertUser(U(9), { display_name: 'n9', store: 'ohashi', member: 1 }); add(9, '4', 1); add(9, '30', 3); run(`UPDATE enrollments SET next_at=${t - 1} WHERE scenario='30'`); run(`INSERT INTO user_tags (user_id,tag) VALUES ('${U(9)}','大橋')`); // どちらも次は 33 番
  add(10, '40', 0); await e.upsertUser(U(10), { display_name: 'n10', store: 'hakata', rich_menu: 'prospect_trial' }); run(`INSERT INTO user_tags (user_id,tag) VALUES ('${U(10)}','見込み客')`); // 入会の処理待ち
  const h = c.held[0]; run(`UPDATE enrollments SET step=step+1 WHERE user_id='${h.user_id}' AND scenario='${h.scenario}'`);
  const got = (await list()).map((x) => [x.user_id, x.プロラインですること.replace(/^(\d+番) \S+/, '$1'), x.理由, x.先に確かめること]);
  for (const x of [[U(5), '1番 を外して、1通目から', '外して続きから', ''], [U(5), '53番 を外して、2通目から', '外して続きから', ''], [U(6), '4番', '外す', ''], [U(6), '26番 を外して、33番を最初から', '外して続きから', '26番の1通目が届いたか確かめる'], [U(7), '4番', '外す', ''], [U(7), '33番 を外して、1通目から', '外して続きから', ''], [U(9), '30番 を外して、33番を最初から', '外して続きから', '30番の3通目が届いたか確かめる'], [U(9), '4番', '外す', '']]) assert.ok(got.some((y) => JSON.stringify(y) === JSON.stringify(x)), JSON.stringify([x, got]));
  assert.ok(got.some((x) => x[0] === U(8) && x[2] === 'ブロック中')); assert.ok(got.some((x) => x[0] === h.user_id && x[2] === '外して続きから' && x[3]));
  assert.deepEqual([...new Set(got.map((x) => x[0]))].sort(), [h.user_id, U(5), U(6), U(7), U(8), U(9), U(10)].sort()); // 動きの無い人は出さない
  assert.deepEqual((await list()).filter((x) => x.user_id === U(9)).map((x) => [x.店舗, x.合わせるタグ]), [['大橋', '大橋'], ['大橋', '大橋']]);
  assert.deepEqual((await list()).filter((x) => x.user_id === U(10)).map((x) => [x.プロラインですること.replace(/ .* を/, ' を'), x.店舗, x.合わせるタグ, x.合わせるメニュー]), [['40番 を外して、1通目から', '大橋', '入会の処理待ち（今のタグには合わせない）', 'store_ohashi']]);
  // 店舗を押しまちがえたら、あとに押した方だけが残る。万一 2 つ残っていれば、店舗を確かめると出す
  { const e2 = new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, { calls: 0, push: async () => {}, linkMenu: async () => {} }, () => t); await e2.enroll(U(10), '37'); }
  const ten = async () => (await list()).filter((x) => x.user_id === U(10)).map((x) => [x.理由, x.プロラインですること.split('番')[0], x.店舗]); assert.deepEqual(await ten(), [['外す', '40', '博多'], ['外して続きから', '37', '博多']]);
  add(10, '41', 0); assert.ok((await ten()).every((x) => x[2] === '入会した店舗を確かめる'));
  // まだ保留のままなら、プロラインの方が進んでいても触らない
  run(`UPDATE enrollments SET status='held', step=0 WHERE user_id='${h.user_id}'`); await e.upsertUser(h.user_id, { store: 'ohashi' }); assert.ok((await list()).filter((x) => x.user_id === h.user_id).every((x) => x.理由 === 'そのまま'));
  // プロラインにだけ残っている配信（CRM が先に動かしたので、保留を入れなかった人）も出す
  run(`DELETE FROM enrollments WHERE user_id='${h.user_id}'`); add(1, '26', 0); assert.equal(h.user_id, U(1));
  assert.ok((await list()).some((x) => x.user_id === h.user_id && x.理由 === 'プロラインにだけ残る' && x.プロラインですること.startsWith(`${h.scenario}番`)));
  // CRM での答えで止まるものは「外す」。4 番だけがプロラインに残り、CRM で「登録済み」（26 番）と答えた人
  { const d = { contacts: [data.contacts[0]], rooms: { a: [sent('4', 0, '2027-01-06T08:55')] } }, x = buildCutover(d, convertAll(d), { until: STOP, now: STOP + 1000 }); assert.ok(x.held.some((y) => y.scenario === '4'));
    assert.deepEqual((await DB.prepare(x.files['state.sql']).all()).results.filter((y) => y.user_id === U(1) && /^(4|44)番/.test(y.プロラインですること)).map((y) => [y.理由, y.プロラインですること.split('番')[0]]), [['外す', '4'], ['プロラインにだけ残る', '44']]); }
  // 朝に入れた古い保留は「CRM で始まったもの」に数えない: 朝は 33 番、最後の書き出しでは 21 番に進んでいた人
  { const d = { contacts: [data.contacts[1]], rooms: { b: [sent('21', 0, '2027-01-06T08:55')] } }, x = buildCutover(d, convertAll(d), { until: STOP, now: STOP + 1000 }), u = x.held[0].user_id; assert.deepEqual(x.held.map((y) => y.scenario), ['21']);
    run(`DELETE FROM enrollments WHERE user_id='${u}'`); run(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('${u}','33',1,${t},'held',${STOP + 1000})`); await e.upsertUser(u, { store: 'ohashi' });
    assert.deepEqual((await DB.prepare(x.files['state.sql']).all()).results.filter((y) => y.user_id === u).map((y) => [y.理由, y.プロラインですること.split('番')[0]]), [['プロラインにだけ残る', '21'], ['そのまま', '33']]); }
  // 会員なのに、見込み客向けの配信がプロラインにだけ残っていれば「外す」。会員でなければ決めつけない
  { const d = { contacts: [data.contacts[1]], rooms: { b: [sent('33', 0, '2027-01-06T08:55')] } }, x = buildCutover(d, convertAll(d), { until: STOP, now: STOP + 1000 }), u = x.held[0].user_id; assert.deepEqual(x.held.map((y) => y.scenario), ['33']); run(`DELETE FROM enrollments WHERE user_id='${u}'`);
    for (const [member, act] of [[1, '外す'], [0, 'プロラインにだけ残る']]) { await e.upsertUser(u, { member }); assert.deepEqual((await DB.prepare(x.files['state.sql']).all()).results.filter((y) => y.user_id === u).map((y) => y.理由), [act]); } }
  // 今のシナリオを止めてあるときも、次を自動では始めない
  { const x = buildCutover(data, convertAll(data), { until: STOP, now: STOP + 1000, scenarios: [{ id: '30', enabled: 0, rev: 1, data: null }] }); assert.match((await DB.prepare(x.files['state.sql']).all()).results.find((y) => y.user_id === U(9) && y.理由 === '外して続きから').プロラインですること, /止めているので/); }
  // 止めてある次のシナリオは、自動では始めない。通を足した番号は、プロラインの番号も並べる
  const sc = SCENARIOS['26'], ed = buildCutover(data, convertAll(data), { until: STOP, now: STOP + 1000, scenarios: [{ id: '33', enabled: 0, rev: 1, data: null }, { id: '26', enabled: 1, rev: 1, data: JSON.stringify({ name: 'x', next: '33', start: {}, steps: [{ after: {}, messages: [] }, { ...sc.steps[0], base: 0 }] }) }] });
  run(`UPDATE enrollments SET step=2 WHERE user_id='${U(6)}' AND scenario='26'`);
  const six = (await DB.prepare(ed.files['state.sql']).all()).results.find((x) => x.user_id === U(6) && x.理由 === '外して続きから'); assert.match(six.プロラインですること, /止めているので/); assert.match(six.先に確かめること, /プロラインでは1通目/);
  assert.ok(readOnly(buildCutover(data, convertAll(data), { until: STOP, now: STOP + 1, scenarios: [{ id: 'n1', enabled: 1, rev: 1, data: JSON.stringify({ name: 'Update;--', start: {}, steps: [{ after: {}, messages: [] }] }) }] }).files['state.sql']));
});

test('ブロックの解除: 入会完了を待つ人は見込み客に戻さず、あいさつを待つ人に会員有無の質問を 2 回始めない', async () => {
  for (const [join, want, next] of [['40', ['40']], [null, ['1']], [null, ['1', '4'], '33']]) { // 1 番の続きを画面で 4 番以外に変えていれば、4 番を始める
    const DB = fakeD1(), e = new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, { calls: 0, reply: async () => {}, push: async () => {}, linkMenu: async () => {}, profile: async () => ({ displayName: 'A' }) });
    const ev = (type) => e.handleEvent({ type, source: { userId: U(5) }, replyToken: 'r' }); if (next) e.sc = { ...SCENARIOS, 1: { ...SCENARIOS['1'], enabled: true, next }, 4: { ...SCENARIOS['4'], enabled: true } };
    await ev('follow'); if (join) await e.enroll(U(5), join); const menu = (await e.getUser(U(5))).rich_menu; await ev('unfollow'); await ev('follow');
    assert.deepEqual((await DB.prepare("SELECT scenario FROM enrollments WHERE status='active'").all()).results.map((x) => x.scenario), want);
    if (join) assert.equal((await e.getUser(U(5))).rich_menu, menu);
  }
});

test('切り戻しの順番: 管理画面・手順書の本文・コマンド欄・切り戻しの文書で同じ', async () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), guide = read('docs/cutover-guide.md');
  const parts = { 画面: read('src/extra-pages.js').split('<ol>')[1].split('</ol>')[0], 本文: guide.split('## 5. 元に戻す')[1].split('**「稼働中」に戻すと')[0].split('次の順番で戻します')[1].split('1. **あなた**')[1], コマンド欄: guide.split('### 元に戻すときのコマンド')[1].split('```')[1], 文書: read('docs/webhook-failover.md').split('## 手順')[1].split('### 止まるもの')[0] };
  for (const [name, text] of Object.entries(parts)) {
    let at = -1;
    for (const step of ['配信をすべて止める', 'Webhook URL', '予約返信', 'こんにちは', 'メニュー', '15 ?分以上', '出た人を、全員、プロラインで', '「1 人ずつの直し方」', '「稼働中」に戻', 'まだ返していない人', '一斉配信', 'QR ?(を|に)']) {
      const m = text.slice(at + 1).search(new RegExp(step)); assert.ok(m >= 0, `${name}: 「${step}」が無いか、順番がちがう`); at += 1 + m;
    }
  }
});

test('友だちの照合: 名前を読めない人がいれば、照合を作らずに失敗で終わる', () => {
  const dir = mkdtempSync(join(tmpdir(), 'match-')), w = (f, x) => { writeFileSync(join(dir, f), x); return join(dir, f); };
  const mock = w('m.mjs', `globalThis.setTimeout = (f) => queueMicrotask(f); globalThis.fetch = async (u) => { const p = String(u).split('/bot/')[1]; return p === 'info' ? Response.json({ premiumId: '@anchoragekick' }) : p.startsWith('followers') ? Response.json({ userIds: ['${U(1)}', '${U(8)}'] }) : Response.json({ displayName: 'x' }, { status: Number(process.env.ST) }); };`);
  const run = (st) => { const r = spawnSync(process.execPath, ['--import', pathToFileURL(mock).href, 'scripts/fetch-followers.mjs', w('e.json', JSON.stringify(data)), w('t.json', '{"LINE_SOURCE_ACCESS_TOKEN":"x"}'), join(dir, st)], { cwd: new URL('..', import.meta.url), env: { ...process.env, ST: st } }); return [r.status, existsSync(join(dir, st, 'match.json'))]; };
  try { assert.deepEqual([run('200'), run('404'), run('500')], [[0, true], [0, true], [1, false]]); mkdirSync(join(dir, '500')); w('500/match.json', '{}'); assert.deepEqual(run('500'), [1, false]); } finally { rmSync(dir, { recursive: true, force: true }); }
});
