import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fakedb.js';
import { Engine, computeAt, SCENARIOS } from '../src/engine.js';
import { waiting } from '../src/extras.js';

function setup() {
  let now = Date.UTC(2026, 11, 19, 1, 0); // 2026-12-19 10:00 JST
  const sent = [], replies = [], links = [];
  const line = {
    push: async (to, m) => sent.push({ to, m }),
    reply: async (tok, m) => replies.push(m),
    profile: async () => ({ displayName: 'テスト' }),
    linkMenu: async (u, id) => links.push(id),
  };
  const env = { DB: fakeD1(), TZ_OFFSET_MIN: '540', PUBLIC_URL: 'https://crm.example', __sleep: false };
  const engine = new Engine(env, line, () => now);
  return { engine, env, sent, replies, links, advance: (ms) => { now += ms; }, setNow: (t) => { now = t; }, getNow: () => now };
}
// 定期実行1回ごとに問い合わせ回数を数え直す
const tick = async (e) => { for (let i = 0; i < 8; i++) { e.db.count = 0; await e.processDue(); } };
const H = 3600e3, D = 24 * H;
const jst = (ms) => new Date(ms + 9 * H).toISOString().slice(0, 16);

test('computeAt: N日後の指定時刻（日本時間）', () => {
  const base = Date.UTC(2026, 11, 19, 1, 0); // 10:00 JST
  assert.equal(jst(computeAt(base, { d: 1, at: '18:00' })), '2026-12-20T18:00');
  assert.equal(jst(computeAt(base, { d: 0, at: '18:00' })), '2026-12-19T18:00');
  assert.equal(computeAt(base, { s: 10 }), base + 10000);
  assert.equal(computeAt(base, {}), base);
});

test('全シナリオの次シナリオ・ボタン先が存在する', async () => {
  const { REPLIES, KEYWORDS } = await import('../src/engine.js');
  for (const [id, s] of Object.entries(SCENARIOS)) {
    if (s.next) assert.ok(SCENARIOS[s.next], `${id}.next`);
    for (const st of s.steps) for (const m of st.messages || []) if (m.type === 'buttons') for (const [, k] of m.options) assert.ok(REPLIES[k], `${id} button ${k}`);
  }
  for (const r of Object.values(REPLIES)) for (const s of [...(r.start || []), ...(r.stop || [])]) assert.ok(SCENARIOS[s], s);
  for (const k of Object.values(KEYWORDS)) for (const s of k.start || []) assert.ok(SCENARIOS[s], s);
});

test('友だち追加 → あいさつ → 会員確認 → 過去動画開始', async () => {
  const { engine, sent, advance } = setup();
  await engine.handleEvent({ type: 'follow', source: { userId: 'U1' }, replyToken: 'x' });
  await tick(engine);
  assert.match(sent[0].m[0].text, /テストさん/);         // あいさつ（名前差し込み）
  assert.ok(!sent[0].m[0].text.includes('(moon'));       // 絵文字変換済み
  advance(10e3); await tick(engine);
  assert.equal(sent[1].m[1].type, 'flex');               // 会員かどうかの質問
  const tags = await engine.tags('U1');
  assert.ok(tags.includes('見込み客'));
  advance(10 * 60e3); await tick(engine);         // 44は10分後に開始 → 翌日18時に1通目
  const e44 = await engine.db.prepare("SELECT * FROM enrollments WHERE scenario='44'").first();
  assert.ok(e44 && e44.step === 1);
});

test('「メンバーです」→ アクティブ → 店舗 → 店舗メニューと新規会員フォロー', async () => {
  const { engine, replies } = setup();
  await engine.handleEvent({ type: 'follow', source: { userId: 'U2' } });
  await engine.db.prepare("INSERT INTO richmenus VALUES ('store_arae','rm-arae')").run();
  await engine.handleEvent({ type: 'postback', source: { userId: 'U2' }, replyToken: 't', postback: { data: 'r=member_yes' } });
  await engine.handleEvent({ type: 'postback', source: { userId: 'U2' }, replyToken: 't', postback: { data: 'r=active' } });
  await engine.handleEvent({ type: 'postback', source: { userId: 'U2' }, replyToken: 't', postback: { data: 'r=store_arae' } });
  const u = await engine.getUser('U2');
  assert.equal(u.store, 'arae'); assert.equal(u.member, 1); assert.equal(u.rich_menu, 'store_arae');
  const act = (await engine.db.prepare("SELECT scenario FROM enrollments WHERE user_id='U2' AND status='active'").all()).results.map((r) => r.scenario);
  assert.ok(act.includes('21')); assert.ok(!act.includes('4')); assert.ok(!act.includes('26'));
  assert.match(replies.at(-1)[0].text, /荒江のリッチメニュー/);
});

test('入会申込キーワード → 入会完了（管理画面） → 21 → 17', async () => {
  const { engine, sent, advance } = setup();
  await engine.handleEvent({ type: 'follow', source: { userId: 'U3' } });
  await engine.handleEvent({ type: 'message', source: { userId: 'U3' }, replyToken: 't', message: { type: 'text', text: 'メンバー登録申込（博多）' } });
  await tick(engine);
  assert.ok(sent.some((s) => /memberentry_hakata/.test(s.m[0]?.text || '')));
  await engine.enroll('U3', '37'); // 管理画面の「入会完了：博多」
  await tick(engine);
  const u = await engine.getUser('U3');
  assert.equal(u.store, 'hakata'); assert.equal(u.member, 1);
  assert.ok((await engine.tags('U3')).includes('メンバー'));
  advance(1 * H); await tick(engine); // 1時間後に21へ
  const e21 = await engine.db.prepare("SELECT * FROM enrollments WHERE user_id='U3' AND scenario='21'").first();
  assert.equal(e21.status, 'active');
  for (let i = 0; i < 30; i++) { advance(D); await tick(engine); }
  const e17 = await engine.db.prepare("SELECT * FROM enrollments WHERE user_id='U3' AND scenario='17'").first();
  assert.ok(e17, '17に移動している');
});

test('入会完了の処理待ちに届いた申込: フォームを始めず、受付の返信をして、未返信に出す', async () => {
  for (const status of ['active', 'held']) for (const word of ['大橋', '博多', '荒江', '長浜']) {
    const { engine, sent, replies, getNow } = setup(), say = (id, text) => engine.handleEvent({ type: 'message', source: { userId: 'U5' }, replyToken: 't', message: { type: 'text', id, text } });
    await engine.upsertUser('U5', { display_name: 'A' }); await engine.upsertUser('UST', { notify: 1 }); await engine.enroll('U5', '40');
    if (status === 'held') await engine.db.prepare("UPDATE enrollments SET status='held'").run();
    await say('1', `メンバー登録申込（${word}）`);
    assert.deepEqual((await engine.db.prepare("SELECT scenario FROM enrollments WHERE user_id='U5' AND status IN ('active','held')").all()).results.map((r) => r.scenario), ['40']);
    assert.match(replies.at(-1)[0].text, /順次返信/);
    assert.match(sent.find((s) => s.to === 'UST').m[0].text, /入会の処理待ち］メンバー登録申込/);
    assert.deepEqual((await waiting(engine.db, getNow())).map((r) => r.body), [`［入会の処理待ち］メンバー登録申込（${word}）`]);
    // 末尾に改行のある申込も同じ。送信を取り消したら、操作の記録からも消える
    const logs = async () => (await engine.db.prepare("SELECT COUNT(*) AS n FROM events WHERE user_id='U5' AND kind='message'").first()).n;
    await say('9', `メンバー登録申込（${word}）\n`); assert.equal(await logs(), 2);
    await engine.handleEvent({ type: 'unsend', source: { userId: 'U5' }, unsend: { messageId: '9' } }); assert.equal(await logs(), 0);
    // 入会完了が送られたあとの申込は、今までどおり始める
    if (status === 'active') { await tick(engine); await say('2', `メンバー登録申込（${word}）`); assert.equal((await engine.db.prepare("SELECT COUNT(*) AS n FROM enrollments WHERE scenario IN ('35','36','38','39')").first()).n, 1); }
  }
});

test('無料体験クーポン：URL発行、7日後に終了通知と入会特典、30へ', async () => {
  const { engine, replies, sent, advance } = setup();
  await engine.handleEvent({ type: 'follow', source: { userId: 'U4' } });
  await engine.handleEvent({ type: 'message', source: { userId: 'U4' }, replyToken: 't', message: { type: 'text', text: '#無料体験クーポン' } });
  assert.match(replies.at(-1)[0].text, /https:\/\/crm\.example\/c\/\w+/);
  const c = await engine.db.prepare("SELECT * FROM coupons WHERE user_id='U4' AND kind='trial'").all();
  assert.equal(c.results.length, 1); // キーワードとシナリオで二重発行しない
  for (let i = 0; i < 10; i++) { advance(D); await tick(engine); }
  assert.ok(sent.some((s) => /入会特典クーポン/.test(s.m[0]?.text || '') && /\/c\//.test(s.m[0].text)));
  const e30 = await engine.db.prepare("SELECT * FROM enrollments WHERE user_id='U4' AND scenario='30'").first();
  assert.ok(e30);
});

test('ブロック中の人には送らず、ブロック解除で再開', async () => {
  const { engine, sent, replies, advance } = setup();
  await engine.handleEvent({ type: 'follow', source: { userId: 'U5' } });
  await engine.handleEvent({ type: 'unfollow', source: { userId: 'U5' } });
  const n = sent.length;
  advance(D); await tick(engine);
  assert.equal(sent.length, n);
  await engine.handleEvent({ type: 'follow', source: { userId: 'U5' }, replyToken: 't' });
  assert.match(replies.at(-1)[0].text, /ブロック解除/);
});

test('店舗を答え直すと、前の店舗タグは残らない', async () => {
  const { engine } = setup();
  const pb = (r) => engine.handleEvent({ type: 'postback', source: { userId: 'U6' }, replyToken: 't', postback: { data: `r=${r}` } });
  await pb('near_hakata'); await pb('store_ohashi');
  const tags = await engine.tags('U6');
  assert.ok(tags.includes('大橋')); assert.ok(!tags.includes('博多'));
  await engine.enroll('U6', '42'); await tick(engine);
  const after = await engine.tags('U6');
  assert.ok(after.includes('長浜')); assert.ok(!after.includes('大橋'));
});

test('リッチメニュー未登録の間は、切り替わったと案内しない', async () => {
  const { engine, replies, sent } = setup();
  await engine.handleEvent({ type: 'postback', source: { userId: 'U7' }, replyToken: 't', postback: { data: 'r=store_ohashi' } });
  assert.doesNotMatch(replies.at(-1)[0].text, /リッチメニュー/);
  assert.match(replies.at(-1)[0].text, /大橋のメンバーとして登録/);
  await engine.enroll('U7', '40'); await tick(engine);
  const welcome = () => sent.filter((s) => /ご入会ありがとう/.test(s.m[0]?.text || '')).at(-1).m[0].text;
  assert.doesNotMatch(welcome(), /リッチメニュー/);
  assert.match(welcome(), /アンカレ・ラウンジ/);
  await engine.db.prepare("INSERT INTO richmenus VALUES ('store_hakata','rm-hakata')").run();
  await engine.enroll('U7', '37'); await tick(engine);
  assert.match(welcome(), /博多のメンバー用リッチメニュー/);
});

test('記録のない人のブロックは登録せず、次の友だち追加は新規扱い', async () => {
  const { engine } = setup();
  await engine.handleEvent({ type: 'unfollow', source: { userId: 'U8' } });
  assert.ok(!(await engine.getUser('U8')));
  await engine.handleEvent({ type: 'follow', source: { userId: 'U8' } });
  assert.ok(await engine.db.prepare("SELECT * FROM enrollments WHERE user_id='U8' AND scenario='1'").first());
});
