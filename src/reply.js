// 1人あての返信・予約送信。今すぐの返信も予約も scheduled_messages に1行作ってから送る
// - 同じ操作が2回来ても1行（retry_key が一意）。LINEにも同じ再送キーで送るので、二重に届かない
// - 送る内容（payload）は最初に送る前に決めて保存し、送り直しとトークの記録に同じものを使う
// - 届いたか分からないときは「送信中」のまま残し、cron が同じキーで確かめ直す。期限を過ぎたら unknown にする
import { InputError, cleanBubbles } from './broadcast.js';
import { checkSendAt } from './extras.js';
import { outgoingStatements } from './messages.js';

// LINEは1回の送信で5件まで。超えると2回に分かれて2通分になるため、本文を除いて4つまでにする
export const MAX_MEDIA = 4;
const MAX_RENDERED = 5000; // 差し込んだあとの、LINEの1つの本文の上限
const LEASE = 15 * 60e3; // これより長く「送信中」なら、途中で止まったとみなす（cron の1回は最大15分）
// 返信だけの定期実行（wrangler.toml の crons の2つ目と同じ文字）
export const REPLY_CRON = '1-59/5 * * * *';
// 問い合わせは1回の処理で50回まで。1行に最大8回（ふつうは3回）。予約が多くても、確かめ直しの分（10回以上）を必ず残す
const SEND_QUERIES = 22, RECOVER_QUERIES = 40, MAX_ROWS = 20;
// LINEへの呼び出しも1回の処理で50回まで（問い合わせとは別に数える）。1行で最大2回送るので、始める前に2回分あることを確かめる
const MAX_CALLS = 50 - 2;
const KEY_LIFE = 23 * 3600e3; // LINEが再送キーを覚えているのは24時間。余裕を1時間とる

// 添付（JSON）を確かめて整える
export function cleanMedia(raw) {
  if (!raw) return [];
  let list; try { list = JSON.parse(raw); } catch { list = null; }
  if (!Array.isArray(list) || list.some((b) => b?.type !== 'image' && b?.type !== 'video')) throw new InputError('添付の指定が正しくありません。画面を開き直してください。');
  if (list.length > MAX_MEDIA) throw new InputError(`画像・動画は、画像URLも合わせて${MAX_MEDIA}つまでです。`);
  return list.length ? cleanBubbles(list) : [];
}
// 予約の一覧に出す文言。壊れた行があっても画面は開けるようにする
export function mediaLabels(raw) {
  try { return cleanMedia(raw).map((b) => (b.type === 'video' ? '[動画]' : '[画像]')); } catch { return ['[添付を読めません]']; }
}
// ログには種類だけを出す（例外の文には、本文やURLが入ることがある）
export const what = (e) => e?.status || e?.name || 'error';
export const newNonce = () => crypto.randomUUID();

// 本文・画像URL・添付 → 吹き出しの一覧（画面から来たときと、保存した行を送るときの両方で確かめる）
function bubbles({ text, image, media }) {
  const files = cleanMedia(media), pic = image ? cleanBubbles([{ type: 'image', url: image }]) : [];
  if (!text && !image && !files.length) throw new InputError('本文を入れるか、画像・動画を選んでください。');
  if (files.length + pic.length > MAX_MEDIA) throw new InputError(`画像・動画は、画像URLも合わせて${MAX_MEDIA}つまでです。`);
  return [...(text ? [{ type: 'text', text }] : []), ...files, ...pic];
}
async function build(engine, user, row) {
  const out = await engine.render(user, bubbles(row));
  if (out.some((m) => m.type === 'text' && m.text.length > MAX_RENDERED)) throw new InputError(`名前などを差し込むと、本文が長すぎます（${MAX_RENDERED}文字まで）。`);
  return out;
}
// 受け付ける前の確認。クーポンは送るときに発行するので、ここでは長さだけ見込む
const check = (engine, user, row) => build(Object.assign(Object.create(engine), { couponUrl: async () => 'x'.repeat(engine.publicUrl.length + 19) }), user, row);

// 画面の1回の操作と内容から決まる再送キー（UUIDの形）
async function operationKey(nonce, parts) {
  if (!/^[\w-]{16,64}$/.test(nonce || '')) throw new InputError('画面が古くなっています。内容を確かめて、もう一度「返信する」を押してください。');
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([nonce, ...parts]))))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// LINEの返事の本文は、画面にも記録にも出さない
const reason = (e) => (e.status === 429 ? (/monthly limit/.test(e.message) ? '今月の通数の上限に達しています。' : 'LINEが混み合っています。しばらくしてからお試しください。') : `LINEが受け付けませんでした（エラー ${e.status}）。`);
const UNKNOWN = '届いたか確認できませんでした。お客様に確かめるなどして、必要なら送り直してください。';

// 画面の「返信する」。戻り値は { status, error }（status は行の状態）
export async function submitReply(engine, user, form, by) {
  const { db } = engine, id = user.user_id, row = { text: form.text, image: form.image, media: form.media };
  // 整えたあとの内容からキーを作る（画面に出し直した添付は書き方が変わることがあり、そのままだと別の操作に見える）
  const items = bubbles(row), key = await operationKey(form.nonce, [id, items, form.at || '']);
  const find = () => db.prepare('SELECT * FROM scheduled_messages WHERE retry_key=?').bind(key).first();
  let s = await find(); // 前に受け付けた操作なら、その結果を返す（日時なども確かめ直さない）
  if (!s) {
    if (engine.line.stopped) throw new InputError('アンカレ・ステップからの送信を止めています。');
    const list = items.filter((b) => b.type !== 'text');
    await check(engine, user, row);
    const now = engine.now(), at = form.at ? checkSendAt(form.at, now) : now;
    // 画像URLも添付と同じ列にまとめる
    await db.prepare('INSERT INTO scheduled_messages (user_id,text,media,send_at,by_name,created_at,retry_key) VALUES (?,?,?,?,?,?,?) ON CONFLICT(retry_key) DO NOTHING')
      .bind(id, row.text, list.length ? JSON.stringify(list) : null, at, by, now, key).run();
    s = await find();
    // 記録の失敗を、送信の失敗と見せない
    try { await engine.log(id, 'admin', form.at ? `予約 ${form.at} (${by})` : `reply (${by})`); } catch (e) { console.error('reply log', what(e)); }
  }
  if (!form.at && s.status === 'waiting' && !engine.line.stopped) {
    // 行はもうあるので、ここで失敗しても「失敗」とは言わない（cron が続きを送る）
    try { await dispatch(engine, s); } catch (e) { console.error('reply', what(e)); }
    try { s = await find(); } catch (e) { console.error('reply', what(e)); s = { ...s, status: 'sending' }; }
  }
  return s;
}

// 送る直前のお客様の情報（差し込みとブロックの確認に使う）
const USER = ['display_name', 'store', 'blocked', 'rowid AS rid'].map((c) => `(SELECT ${c.split(' ')[0]} FROM users u WHERE u.user_id=scheduled_messages.user_id) AS ${c.split(' ').at(-1)}`).join(', ');
// 1行を送る。waiting → sending（claim）→ sent / error / unknown
async function dispatch(engine, s) {
  const { db, line } = engine, now = engine.now();
  // いまの処理だけが結果を書く。記録（events）の失敗で、結果を取り消さない
  const settle = async (status, error) => {
    const r = await db.prepare('UPDATE scheduled_messages SET status=?, error=? WHERE id=? AND status=? AND claim IS ? AND (payload IS NULL)=?').bind(status, error, s.id, s.status, s.claim, s.payload ? 0 : 1).run();
    if (r.meta?.changes) { try { await engine.log(s.user_id, 'error', `返信・予約送信: ${error}`); } catch (e) { console.error('reply log', what(e)); } }
  };
  let before = !!s.payload; // 前の回が、LINEに届いているかもしれない
  if (s.status === 'sending' && !s.claim) return settle('unknown', UNKNOWN); // 以前の版で止まった行
  const since = before ? s.pushed_at : s.first_at;
  if (since && now - since > KEY_LIFE) return before ? settle('unknown', UNKNOWN) : settle('error', '送る準備に失敗し続けたため、送信をやめました。');

  // 先に「送信中」にする（同時に動いても、書けた1つだけが進む）。ここから先で止まったら、LEASE のあと cron がやり直す
  const mine = await db.prepare(`UPDATE scheduled_messages SET status='sending', claim=?, claimed_at=?, first_at=COALESCE(first_at,?), retry_key=COALESCE(retry_key,?) WHERE id=? AND status=? AND claim IS ? RETURNING *, ${USER}`)
    .bind(crypto.randomUUID(), now, now, crypto.randomUUID(), s.id, s.status, s.claim).first();
  if (!mine) return;
  s = mine;
  before = !!s.payload; // 読んでから「送信中」にするまでの間に、前の処理が内容を保存していることがある。その内容と時刻をそのまま使う
  if (!before) {
    if (s.blocked !== 0) return settle('error', 'ブロックされているため送信できませんでした。');
    let msgs;
    try { msgs = await build(engine, s, s); } catch (e) { if (e instanceof InputError) return settle('error', e.message); throw e; }
    // 送る内容を決めて保存してから送る
    const ready = { payload: JSON.stringify(msgs), pushed_at: engine.now() };
    const r = await db.prepare("UPDATE scheduled_messages SET payload=?, pushed_at=? WHERE id=? AND status='sending' AND claim=? AND payload IS NULL").bind(ready.payload, ready.pushed_at, s.id, s.claim).run();
    if (!r.meta?.changes) return;
    s = { ...s, ...ready };
  }
  const list = JSON.parse(s.payload);
  // トークに残す時刻。この回で受け付けられたら、この回で送り始めた時刻。前の回が受け付けられていた（409）なら、
  // どの回かは分からないので、最初に送り始めた時刻。わざと早いほうに倒す（遅くすると、その間に届いたお客様の
  // メッセージが「返信済み」に見えて見落とす。早ければ未返信一覧に残るだけで、「対応済み」で消せる）
  let at;
  for (let i = 1; ; i++) {
    const start = engine.now();
    try { await line.push(s.user_id, list, s.retry_key); at = start; break; } catch (e) {
      if (e.status === 409) { at = s.pushed_at; break; } // 前の回が受け付けられている
      // 前の回の結果が分からないときは、断られても失敗と決めない（届いている可能性が残る）
      if (e.status && e.status < 500 && !before && i === 1) return settle('error', reason(e));
      if (i === 2) { console.error('reply: LINE の結果が分からない', e.status || e.name); return; } // 「送信中」のまま残し、cron が確かめ直す
    }
  }
  // 記録と「送信済み」は同時に書く。失敗したら「送信中」のまま残り、cron が 409 を受けて書き直す
  const guard = { sql: "EXISTS (SELECT 1 FROM scheduled_messages WHERE id=? AND status='sending' AND claim=?)", binds: [s.id, s.claim] };
  try {
    await db.batch([...outgoingStatements(db, [s.user_id], list, 'chat', at, guard),
      db.prepare("UPDATE scheduled_messages SET status='sent', error=NULL WHERE id=? AND status='sending' AND claim=?").bind(s.id, s.claim)]);
  } catch (e) { console.error('reply record', what(e)); }
}

// 何行か続けて送る。1行の失敗で止めない
async function each(engine, rows, max) {
  for (const s of rows) {
    if (engine.db.count > max || engine.line.calls > MAX_CALLS) break; // 残りは次の回
    try { await dispatch(engine, s); } catch (e) { console.error('reply cron', what(e)); }
  }
}
// 定期実行：時刻が来た予約を送り、途中で止まったものを確かめ直す
export async function runReplies(engine) {
  const { db } = engine, now = engine.now();
  // 片方を読めなくても、もう片方は進める。失敗は最後にまとめて伝える
  // 確かめ直しの順番は毎回変える（書き込めない行があっても、ほかの行にいつか必ず番が来る）
  const failed = [];
  for (const [name, where, bind, max] of [
    ['予約', "status='waiting' AND send_at<=? ORDER BY send_at", now, SEND_QUERIES],
    ['確かめ直し', "status='sending' AND COALESCE(claimed_at,send_at)<=? ORDER BY RANDOM()", now - LEASE, RECOVER_QUERIES],
  ]) {
    try { await each(engine, (await db.prepare(`SELECT * FROM scheduled_messages WHERE ${where} LIMIT ${MAX_ROWS}`).bind(bind).all()).results, max); } catch (e) { failed.push(`${name} (${what(e)})`); }
  }
  if (failed.length) throw new Error(`reply cron: 読めない ${failed.join('・')}`);
}
