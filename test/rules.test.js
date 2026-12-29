import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fakedb.js';
import { Engine } from '../src/engine.js';
import worker from '../src/index.js';

function setup() {
  const sent = [], replies = [];
  const line = { push: async (to, m) => sent.push({ to, m }), reply: async (t, m) => replies.push(m), profile: async () => ({ displayName: 'テスト' }), linkMenu: async () => {} };
  const env = { DB: fakeD1(), TZ_OFFSET_MIN: '540', PUBLIC_URL: 'https://step.example', __sleep: false };
  return { engine: new Engine(env, line, () => Date.UTC(2026, 11, 20, 3)), env, sent, replies };
}
const addRule = (db, trigger, match, actions, enabled = 1) => db.prepare('INSERT INTO rules (name,trigger,match,actions,enabled,created_at,updated_at) VALUES (?,?,?,?,?,0,0)').bind(`r-${match}`, trigger, match, JSON.stringify(actions), enabled).run();
const tags = async (e, u) => (await e.tags(u)).sort();
const pb = (e, u, key) => e.handleEvent({ type: 'postback', source: { userId: u }, replyToken: 't', postback: { data: `r=${key}` } });

test('ボタンを押したらタグを付ける（組み込みの応答も動く）', async () => {
  const { engine, env, replies } = setup();
  await addRule(env.DB, 'postback', 'member_yes', { tagsAdd: ['体験希望'] });
  await pb(engine, 'U1', 'member_yes');
  assert.ok((await tags(engine, 'U1')).includes('体験希望'));
  assert.equal(replies.length, 1); // もともとの「回答ありがとうございます」
  assert.equal((await env.DB.prepare('SELECT fired FROM rules').first()).fired, 1);
});

test('組み込みの応答がないキーでもルールは動く。止めたルールは動かない', async () => {
  const { engine, env } = setup();
  await addRule(env.DB, 'postback', 'custom1', { tagsAdd: ['A'] });
  await addRule(env.DB, 'postback', 'custom1', { tagsAdd: ['B'] }, 0);
  await pb(engine, 'U1', 'custom1');
  assert.deepEqual(await tags(engine, 'U1'), ['A']);
});

test('タグが付いたらメッセージを送る。新しく付いたときだけ', async () => {
  const { engine, env, sent } = setup();
  await engine.upsertUser('U1', { display_name: '山田' });
  await addRule(env.DB, 'tag', 'VIP', { text: '[[name]]、ようこそ' });
  await engine.applyActions('U1', { tagsAdd: ['VIP'] });
  await engine.applyActions('U1', { tagsAdd: ['VIP'] });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].m[0].text, '山田さん、ようこそ');
  // タグだけの変更でも、更新の時刻が変わる（切替の最後の差分が「CRM が先に動かした人」を見分けるのに使う）
  await env.DB.prepare('UPDATE users SET updated_at=1').run(); await engine.applyActions('U1', { tagsRemove: ['VIP'] });
  assert.notEqual((await env.DB.prepare('SELECT updated_at FROM users').first()).updated_at, 1);
});

test('タグ→タグの輪は上限で止まる', async () => {
  const { engine, env } = setup();
  await addRule(env.DB, 'tag', 'A', { tagsAdd: ['B'], tagsRemove: ['A'] });
  await addRule(env.DB, 'tag', 'B', { tagsAdd: ['A'], tagsRemove: ['B'] });
  await engine.applyActions('U1', { tagsAdd: ['A'] });
  const fired = (await env.DB.prepare('SELECT SUM(fired) AS n FROM rules').first()).n;
  assert.ok(fired <= 3, `fired ${fired}`);
});

test('管理画面でルールを追加できる（オーナーのみ）', async () => {
  const e = { DB: fakeD1(), PUBLIC_URL: 'https://step.example', ADMIN_PASSWORD: 'pw', LINE_CHANNEL_ACCESS_TOKEN: 't', __sleep: false };
  const auth = { authorization: 'Basic ' + btoa('owner:pw'), origin: 'https://step.example' };
  const body = new URLSearchParams({ op: 'add', name: '体験ボタン→タグ', trigger: 'postback', match_postback: 'member_yes', tags_add: '体験希望、広告', start: '' });
  const res = await worker.fetch(new Request('https://step.example/admin/rules', { method: 'POST', body, headers: auth }), e, { waitUntil() {} });
  const html = await res.text();
  assert.match(html, /ルールを追加しました/);
  assert.match(html, /タグを付ける：体験希望、広告/);
  const r = await e.DB.prepare('SELECT * FROM rules').first();
  assert.deepEqual(JSON.parse(r.actions).tagsAdd, ['体験希望', '広告']);
  const bad = await worker.fetch(new Request('https://step.example/admin/rules', { method: 'POST', body: new URLSearchParams({ op: 'add', name: 'x', trigger: 'postback', match_postback: 'member_yes' }), headers: auth }), e, { waitUntil() {} });
  assert.match(await bad.text(), /することを1つ以上/);
});
