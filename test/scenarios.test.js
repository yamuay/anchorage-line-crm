// シナリオ編集画面
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fakedb.js';
import { Engine, SCENARIOS } from '../src/engine.js';
import { Line } from '../src/line.js';
import { handleAdmin } from '../src/admin.js';
import { mergeScenarios, remapSteps } from '../src/scenarios.js';
import { buildCutover } from '../scripts/lib/cutover.mjs';
import { TEMPLATES } from '../scripts/lib/resume.mjs';

const T0 = Date.parse('2026-12-20T10:00:00+09:00'), MIN = 60e3, H = 60 * MIN;
function setup() {
  const s = { now: T0, calls: [] }, env = { DB: fakeD1(), ADMIN_PASSWORD: 'pw', PUBLIC_URL: 'https://step.example', LINE_CHANNEL_SECRET: 'sec', __sleep: false };
  const line = { calls: 0, push: async (to, m, key, o) => { s.calls.push({ to, m, silent: !!o?.silent }); }, reply: async () => {}, linkMenu: async () => {}, profile: async () => ({ displayName: 'x' }) };
  const exec = (q) => env.DB.raw.exec(q), q = (x) => env.DB.raw.prepare(x).all().map((r) => ({ ...r }));
  exec("INSERT INTO users (user_id,display_name,blocked,member,notify) VALUES ('U1','花子',0,0,1),('U2','太郎',0,0,0)");
  const fresh = () => new Engine(env, line, () => s.now);
  const req = (path, body, { json, auth = 'o:pw' } = {}) => handleAdmin(new Request(`https://step.example${path}`, { method: body ? 'POST' : 'GET', body: body ? (json ? JSON.stringify(body) : new URLSearchParams(body)) : undefined, headers: { authorization: `Basic ${btoa(auth)}` } }), env, fresh(), line);
  const api = async (op, body, o) => { const r = await req(`/admin/scenarios/${op}`, body, { json: true, ...o }); return { status: r.status, ...(await r.json()) }; };
  const op = (o, id, x) => req('/admin/scenarios', { op: o, id }, x);
  // 画面が送る形。編集画面に埋め込まれた内容から作る
  const open = async (id) => {
    const c = JSON.parse((await (await req(`/admin/scenarios?id=${id}`)).text()).match(/id="cfg">(.*?)<\/script>/)[1]), sc = mergeScenarios(q('SELECT * FROM scenarios'))[id];
    const steps = c.steps.map((st, i) => ({ ...st, after: i < c.steps.length - 1 ? c.steps[i + 1].wait : c.end }));
    return { id: c.id, rev: c.rev, name: sc?.name || 'x', next: sc?.next || '', stopOnStart: sc?.stopOnStart || [], start: c.steps[0].wait, steps };
  };
  return Object.assign(s, { env, line, fresh, req, api, op, open, exec, q, cron: () => fresh().processDue() });
}
const txt = (t) => ({ after: { m: 5 }, messages: [{ type: 'text', text: t }] });

test('何も変えずに保存しても、配信される内容・時刻・動作は、全シナリオで変わらない', async () => {
  for (const id of Object.keys(SCENARIOS)) {
    const s = setup(), e = s.fresh(), u = { user_id: 'U1', display_name: '花子' };
    const seen = async () => { const en = s.fresh(), sc = (await en.scenarios())[id], out = []; for (const st of sc.steps) out.push({ m: (await en.render(u, st.messages)).map((m) => JSON.stringify(m).replace(/\/c\/\w+/g, '/c/x')), a: Object.keys(st.after).some((k) => k !== 's' || st.after.s) ? st.after : {}, t: [st.tagsAdd || [], st.tagsRemove || [], st.menu, st.setStore, st.member, st.startOthers] }); return { out, next: sc.next, stop: sc.stopOnStart, c: sc.issueCoupon, start: Object.keys(sc.start).length && sc.start.s !== 0 ? sc.start : {} }; };
    const before = await seen(), r = await s.api('save', await s.open(id));
    assert.equal(r.status, 200, `${id}: ${r.error}`);
    assert.equal(s.q('SELECT COUNT(*) AS n FROM scenarios WHERE data IS NOT NULL')[0].n, 1);
    assert.deepEqual(await seen(), before, id);
  }
});

test('編集した文面と待ち時間（分）で配信し、通知なしも効く', async () => {
  const s = setup(), b = await s.open('33');
  b.steps[0].messages = [{ type: 'text', text: '[[name]]へ変更後' }]; b.steps[0].after = { m: 90 }; b.steps[1].silent = true;
  assert.equal((await s.api('save', b)).status, 200);
  await s.fresh().enroll('U1', '33'); await s.cron();
  assert.equal(s.calls.at(-1).m[0].text, '花子さんへ変更後'); assert.equal(s.calls.at(-1).silent, false);
  s.now = T0 + 89 * MIN; await s.cron(); assert.equal(s.calls.length, 1);
  s.now = T0 + 90 * MIN; await s.cron(); assert.equal(s.calls.length, 2); assert.equal(s.calls[1].silent, true);
});

test('LINEへの通知なし指定は notificationDisabled で送る', async () => {
  const sent = [], l = new Line('t', async (_, o) => { sent.push(JSON.parse(o.body)); return new Response('{}'); });
  await l.push('U', [{ type: 'text', text: 'a' }], undefined, { silent: true }); await l.push('U', [{ type: 'text', text: 'a' }]);
  assert.equal(sent[0].notificationDisabled, true); assert.ok(!('notificationDisabled' in sent[1]));
});

test('配信中の人は、並べ替え・削除・追加のあとも、次に送る予定だった通から続く', async () => {
  assert.deepEqual(remapSteps([0, 1, 2], 3), [0, 1, 2, 3]); assert.deepEqual(remapSteps([null, 0, 2], 3), [1, 2, 2, 3]); assert.deepEqual(remapSteps([2, 0], 3), [1, 0, 0, 2]);
  assert.deepEqual(remapSteps([0], 2), [0, 1, 1]);
  const s = setup(); // 21 は4通
  for (const [u, st, status] of [['U1', 1, 'active'], ['U2', 4, 'held'], ['U1', 2, 'done']]) s.exec(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('${u}','21',${st},${T0},'${status}',0)`);
  const b = await s.open('21'); b.steps.splice(1, 1); b.steps.unshift(txt('追加'));
  assert.equal((await s.api('save', b)).status, 200);
  assert.deepEqual(s.q('SELECT step FROM enrollments ORDER BY id').map((r) => r.step), [2, 4, 2]); // 消えた通の次へ／送り終えた人はそのまま／完了は触らない
  const c = await s.open('21'); c.steps.push(txt('末尾')); await s.api('save', c);
  assert.equal(s.q("SELECT step FROM enrollments WHERE user_id='U2'")[0].step, 5);
  // 最初の内容に戻す：組み込みの2通目は消えていたので、U1 は3通目（位置2）のまま
  assert.equal((await s.op('revert', '21')).status, 303);
  assert.deepEqual(s.q('SELECT step FROM enrollments ORDER BY id').map((r) => r.step), [2, 4, 2]);
  assert.equal((await s.fresh().scenarios())['21'].steps.length, 4);
});

test('同時に編集したとき、後から保存したほうは断り、配信中の人も動かさない', async () => {
  const s = setup(), a = await s.open('21'), b = await s.open('21');
  s.exec(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('U1','21',2,${T0},'active',0)`);
  assert.equal((await s.api('save', a)).status, 200);
  b.steps.unshift(txt('x')); const r = await s.api('save', b);
  assert.equal(r.status, 400); assert.match(r.error, /先に変更/); assert.equal(s.q('SELECT step FROM enrollments')[0].step, 2);
});

test('停止中は新しく始まらず、配信中の人は待つ。有効に戻すと続きから送る', async () => {
  const s = setup(); await s.fresh().enroll('U1', '33'); await s.op('off', '33');
  await s.cron(); assert.equal(s.calls.length, 0);
  assert.equal(await s.fresh().enroll('U2', '33'), false); assert.equal(s.q("SELECT COUNT(*) AS n FROM enrollments WHERE user_id='U2'")[0].n, 0);
  assert.match(await (await s.req('/admin/user/U2', { op: 'start', scenario: '33' })).text(), /停止中のため、登録できません/);
  // 停止中の人がたくさんいても、ほかのシナリオは止まらない
  for (let i = 0; i < 120; i++) s.exec(`INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES ('X${i}','33',0,1,'active',0)`);
  await s.fresh().enroll('U2', '1'); await s.cron(); assert.equal(s.calls.length, 1); assert.equal(s.calls[0].to, 'U2');
  s.exec("DELETE FROM enrollments WHERE user_id LIKE 'X%'"); await s.op('on', '33'); await s.cron(); assert.deepEqual(s.calls.map((c) => c.to), ['U2', 'U1']);
});

test('新規作成・複製・削除', async () => {
  const s = setup(), n = await s.open('new'); n.name = '新作'; n.steps = [txt('こんにちは')];
  const r = await s.api('save', n); assert.equal(r.id, 'n1'); assert.equal((await s.fresh().scenarios()).n1.enabled, false);
  const c = await s.op('copy', '40'); assert.match(c.headers.get('location'), /id=n2/);
  const sc = await s.fresh().scenarios(); assert.equal(sc.n2.steps[0].menu, 'store_ohashi'); assert.equal(sc.n2.enabled, false); assert.deepEqual(sc.n2.stopOnStart, SCENARIOS['40'].stopOnStart);
  assert.equal((await s.op('delete', '40')).status, 400);
  await s.op('on', 'n1'); await s.fresh().enroll('U1', 'n1'); assert.equal((await s.op('delete', 'n1')).status, 400);
  await s.cron(); s.now += H; await s.cron(); assert.equal(s.calls[0].m[0].text, 'こんにちは'); assert.equal(s.q('SELECT status FROM enrollments')[0].status, 'done');
  const b = await s.open('33'); b.next = 'n1'; await s.api('save', b); assert.equal((await s.op('delete', 'n1')).status, 400);
  await s.op('revert', '33'); assert.equal((await s.op('delete', 'n1')).status, 303); assert.equal((await s.fresh().scenarios()).n1, undefined);
});

test('間違った入力は断る：輪になる次のシナリオ、空の本文、知らない差し込み、時刻なし、ボタンの新規追加', async () => {
  const s = setup(), bad = async (id, f, re) => { const b = await s.open(id); f(b); const r = await s.api('save', b); assert.equal(r.status, 400, String(re)); assert.match(r.error, re); };
  await bad('33', (b) => { b.next = '1'; }, /元に戻って/); // 1 → 4 → 33
  await bad('33', (b) => { b.next = '33'; }, /元に戻って/);
  await bad('1', (b) => { b.steps[0].messages[0].text = ' '; }, /1通目 1つ目：本文が空/);
  await bad('1', (b) => { b.steps[0].messages[0].text = '[[nama]]'; }, /使えない差し込み/);
  await bad('1', (b) => { b.steps[0].after = { d: 1, at: '' }; }, /送信時刻/);
  await bad('1', (b) => { b.steps[0].after = { m: -1 }; }, /待ち時間/);
  await bad('1', (b) => { b.steps[0].messages = [{ type: 'buttons', text: 'a' }]; }, /追加できません/);
  await bad('1', (b) => { b.steps.push({ ...b.steps[0] }); }, /開き直して/);
  await bad('1', (b) => { b.steps[0].messages = Array(6).fill({ type: 'text', text: 'a' }); }, /5つまで/);
  assert.equal(s.q('SELECT COUNT(*) AS n FROM scenarios')[0].n, 0);
});

test('編集中の1通を管理者だけにテスト送信し、保存も登録もしない', async () => {
  const s = setup(), b = await s.open('4'); b.steps[0].messages[0].text = 'テスト文';
  const r = await s.api('test', { id: '4', step: b.steps[0] });
  assert.deepEqual(r.ok, ['花子']); assert.equal(s.calls.length, 1); assert.equal(s.calls[0].m[0].text, 'テスト文'); assert.equal(s.calls[0].m[1].type, 'flex');
  assert.equal(s.q('SELECT COUNT(*) AS n FROM enrollments')[0].n + s.q('SELECT COUNT(*) AS n FROM scenarios')[0].n, 0);
});

test('スタッフは見るだけ。変更・テスト送信はできない', async () => {
  const s = setup(); await s.req('/admin/settings', { op: 'staff_add', login: 'staff01', name: 'A', role: 'staff' });
  const { createHash } = await import('node:crypto'); s.exec(`UPDATE staff SET salt='s', hash='${createHash('sha256').update('s:pass').digest('hex')}' WHERE login='staff01'`);
  const auth = 'staff01:pass', page = await s.req('/admin/scenarios?id=33', null, { auth }); assert.equal(page.status, 200); assert.ok(!(await page.text()).includes('id="save"'));
  assert.equal((await s.api('save', await s.open('33'), { auth })).status, 403); assert.equal((await s.api('test', {}, { auth })).status, 403); assert.equal((await s.op('off', '33', { auth })).status, 403);
  assert.equal(s.q('SELECT COUNT(*) AS n FROM scenarios')[0].n, 0);
});

test('表を作る前にデプロイしても、組み込みの内容で配信が続く', async () => {
  const s = setup(); s.exec('DROP TABLE scenarios'); await s.fresh().enroll('U1', '33'); await s.cron(); assert.equal(s.calls.length, 1);
  assert.equal((await s.req('/admin/scenarios')).status, 200);
});

test('本番切り替え：編集したシナリオは、編集後の位置から再開する', () => {
  const steps = SCENARIOS['21'].steps.map((x, base) => ({ ...x, base })), until = Date.parse('2027-01-06T09:00:00+09:00');
  const rows = [{ id: '21', data: JSON.stringify({ ...SCENARIOS['21'], steps: [txt('追加'), ...steps] }), enabled: 1, rev: 'r' }, { id: '17', data: null, enabled: 0, rev: 'q' }];
  const id = 'U' + 'a'.repeat(32), data = { contacts: [{ id: 'c', is_follow: true }], rooms: { c: [{ created_at: '2027-01-05 18:00:00', message_template_id: TEMPLATES[21][0], content: '' }] } };
  const go = (scenarios) => buildCutover(data, { users: [], tags: [] }, { until, idMap: { c: id }, scenarios, now: until });
  assert.equal(go([]).held[0].step, 1); assert.equal(go(rows).held[0].step, 2); assert.deepEqual(go(rows).off, ['17']);
});
