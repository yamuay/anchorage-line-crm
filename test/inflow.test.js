import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fakedb.js';
import { Engine } from '../src/engine.js';
import worker from '../src/index.js';
import { inflowCallback, openInflow } from '../src/inflow.js';

const UID = `U${'a'.repeat(32)}`;
function setup(login = true) {
  const sent = [];
  const line = { push: async (to, m) => sent.push({ to, m }), reply: async () => {}, profile: async () => ({ displayName: '広告さん' }), linkMenu: async () => {} };
  const env = { DB: fakeD1(), PUBLIC_URL: 'https://step.example', LINE_OA_ID: '@test', __sleep: false, ...(login ? { LINE_LOGIN_CHANNEL_ID: '123', LINE_LOGIN_CHANNEL_SECRET: 's' } : {}) };
  return { env, engine: new Engine(env, line, () => Date.UTC(2026, 11, 20, 3)), sent };
}
// LINEログインのトークン発行と検証のまね
const fakeLogin = (sub = UID) => async (u) => (u.endsWith('/token') ? Response.json({ id_token: 'x' }) : Response.json({ sub }));
const start = async (s, code = 'metahkt1') => {
  const res = await openInflow(new Request(`https://step.example/f/${code}`), s.env, s.engine, code);
  const loc = new URL(res.headers.get('location'));
  return { res, loc, nonce: /step_inflow=(\w+)/.exec(res.headers.get('set-cookie') || '')?.[1] };
};
const back = (s, state, nonce, extra = '') => inflowCallback(new Request(`https://step.example/f/callback?code=c&state=${state}${extra}`, { headers: { cookie: `step_inflow=${nonce}` } }), s.env, s.engine, fakeLogin());
const tags = async (s) => (await s.engine.tags(UID)).sort();

test('流入リンク → LINEログイン（友だち追加画面つき）へ。博多の広告用2本は最初から入っている', async () => {
  const s = setup();
  const { loc } = await start(s);
  assert.equal(loc.origin + loc.pathname, 'https://access.line.me/oauth2/v2.1/authorize');
  assert.equal(loc.searchParams.get('bot_prompt'), 'aggressive');
  assert.equal(loc.searchParams.get('redirect_uri'), 'https://step.example/f/callback');
  const codes = (await s.env.DB.prepare("SELECT code, tag FROM links WHERE kind='inflow' ORDER BY id").all()).results.map((r) => `${r.code}:${r.tag}`);
  assert.deepEqual(codes, ['metahkt1:流入_Meta博多', 'gglhkt01:流入_Google博多']);
});

test('ログインが先・友だち追加が後：追加したときにタグが付く（1回だけ）', async () => {
  const s = setup();
  const { loc, nonce } = await start(s);
  const res = await back(s, loc.searchParams.get('state'), nonce, '&friendship_status_changed=true');
  assert.equal(res.headers.get('location'), 'https://line.me/R/ti/p/%40test');
  assert.deepEqual(await tags(s), []);
  await s.engine.handleEvent({ type: 'follow', source: { userId: UID }, replyToken: 'r' });
  assert.ok((await tags(s)).includes('流入_Meta博多'));
  const row = await s.env.DB.prepare('SELECT added, applied_at FROM inflows').first();
  assert.equal(row.added, 1); assert.ok(row.applied_at);
});

test('友だち追加が先・ログインが後：その場でタグが付く', async () => {
  const s = setup();
  await s.engine.handleEvent({ type: 'follow', source: { userId: UID }, replyToken: 'r' });
  const { loc, nonce } = await start(s, 'gglhkt01');
  await back(s, loc.searchParams.get('state'), nonce);
  assert.ok((await tags(s)).includes('流入_Google博多'));
});

test('印が合わないときは記録しない。最初に通ったリンクだけ残す', async () => {
  const s = setup();
  const a = await start(s);
  const st = a.loc.searchParams.get('state');
  await back(s, st.replace(/\.[0-9a-f]+$/, '.000000000000000000000000'), '');
  assert.equal((await s.env.DB.prepare('SELECT COUNT(*) AS n FROM inflows').first()).n, 0);
  await back(s, a.loc.searchParams.get('state'), a.nonce);
  const b = await start(s, 'gglhkt01');
  await back(s, b.loc.searchParams.get('state'), b.nonce);
  const rows = (await s.env.DB.prepare('SELECT l.code FROM inflows i JOIN links l ON l.id=i.link_id').all()).results;
  assert.deepEqual(rows.map((r) => r.code), ['metahkt1']);
});

test('LINEログインの設定がまだなら、数えて友だち追加の画面へ', async () => {
  const s = setup(false);
  const { res } = await start(s);
  assert.equal(res.headers.get('location'), 'https://line.me/R/ti/p/%40test');
  assert.equal((await s.env.DB.prepare("SELECT clicks FROM links WHERE code='metahkt1'").first()).clicks, 1);
});

test('管理画面で流入リンクを作れる', async () => {
  const s = setup();
  const env = { ...s.env, ADMIN_PASSWORD: 'pw', LINE_CHANNEL_ACCESS_TOKEN: 't' };
  const res = await worker.fetch(new Request('https://step.example/admin/links', { method: 'POST', body: new URLSearchParams({ op: 'inflow', label: 'Instagram大橋', tag: '流入_IG大橋' }), headers: { authorization: 'Basic ' + btoa('o:pw'), origin: 'https://step.example' } }), env, { waitUntil() {} });
  const html = await res.text();
  assert.match(html, /流入リンクを作りました/);
  assert.match(html, /Instagram大橋[\s\S]*https:\/\/step\.example\/f\/\w{8}/);
  assert.match(html, /Meta広告（博多）/);
});

test('戻り先が別のブラウザ（Cookieなし）でも、署名した印で本人確認できる', async () => {
  const s = setup();
  const { loc } = await start(s);
  const res = await inflowCallback(new Request(`https://step.example/f/callback?code=c&state=${loc.searchParams.get('state')}`), s.env, s.engine, fakeLogin());
  assert.equal(res.headers.get('location'), 'https://line.me/R/ti/p/%40test');
  assert.equal((await s.env.DB.prepare('SELECT COUNT(*) AS n FROM inflows').first()).n, 1);
});

test('本人確認できずに戻ったときは、理由を記録する（値は残さない）', async () => {
  const s = setup();
  const { loc } = await start(s);
  const state = loc.searchParams.get('state');
  const go = (q) => inflowCallback(new Request(`https://step.example/f/callback?${q}`), s.env, s.engine, fakeLogin());
  const forged = state.replace(/\.[0-9a-f]+$/, '.000000000000000000000000');
  await go(`code=secretcode&state=${forged}`);
  await go(`error=access_denied&state=${state}`);
  const late = new Engine(s.env, s.engine.line, () => Date.UTC(2026, 11, 20, 4));
  await inflowCallback(new Request(`https://step.example/f/callback?code=secretcode&state=${state}`), s.env, late, fakeLogin());
  const d = (await s.env.DB.prepare("SELECT detail FROM events WHERE kind='inflow_skip' ORDER BY id").all()).results.map((r) => r.detail);
  assert.equal(d.length, 3);
  assert.match(d[0], /印が合わない/); assert.match(d[1], /access_denied/); assert.match(d[2], /期限切れ/);
  assert.ok(!d.join().includes('secretcode'));
  assert.deepEqual(await tags(s), []);
});
