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
export const newNonce = () => crypto.randomUUID();

// 本文・画像URL・添付 → 吹き出しの一覧（画面から来たときと、保存した行を送るときの両方で確かめる）
function bubbles({ text, image, media }) {
  const files = cleanMedia(media);
  if (!text && !image && !files.length) throw new InputError('本文を入れるか、画像・動画を選んでください。');
  if (files.length + (image ? 1 : 0) > MAX_MEDIA) throw new InputError(`画像・動画は、画像URLも合わせて${MAX_MEDIA}つまでです。`);
  if (image && !/^https:\/\/\S+$/.test(image)) throw new InputError('画像URLは https:// で始まるものを入れてください。');
  return [...(text ? [{ type: 'text', text }] : []), ...files, ...(image ? [{ type: 'image', url: image }] : [])];
}
async function build(engine, user, row) {
  const out = await engine.render(user, bubbles(row));
  if (out.some((m) => m.type === 'text' && m.text.length > MAX_RENDERED)) throw new InputError(`名前などを差し込むと、本文が長すぎます（${MAX_RENDERED}文字まで）。`);
  return out;
}
// クーポンは、送るときに発行する（予約した時点で期限が始まらないように、長さだけ見込む）
const check = (engine, user, row) => build(engine, user, { ...row, text: row.text.replace(/\[\[coupon:(trial|join)\]\]/g, 'x'.repeat(engine.publicUrl.length + 19)) });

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
  const key = await operationKey(form.nonce, [id, row.text, row.image, row.media || '', form.at || '']);
  const find = () => db.prepare('SELECT * FROM scheduled_messages WHERE retry_key=?').bind(key).first();
  let s = await find(); // 前に受け付けた操作なら、その結果を返す（日時なども確かめ直さない）
  if (!s) {
    const list = bubbles(row).filter((b) => b.type !== 'text');
    await check(engine, user, row);
    const now = engine.now(), at = form.at ? checkSendAt(form.at, now) : now;
    // 画像URLも添付と同じ列にまとめる
    await db.prepare('INSERT INTO scheduled_messages (user_id,text,media,send_at,by_name,created_at,retry_key) VALUES (?,?,?,?,?,?,?) ON CONFLICT(retry_key) DO NOTHING')
      .bind(id, row.text, list.length ? JSON.stringify(list) : null, at, by, now, key).run();
    s = await find();
    // 記録の失敗を、送信の失敗と見せない
    try { await engine.log(id, 'admin', form.at ? `予約 ${form.at} (${by})` : `reply (${by})`); } catch (e) { console.error('reply log', e?.message); }
  }
  if (!form.at && s.status === 'waiting') { await dispatch(engine, { ...s, blocked: user.blocked }); s = await find(); }
  return s;
}

// 1行を送る
async function dispatch(engine, s) {
  const { db, line } = engine, now = engine.now(), claim = crypto.randomUUID();
  const settle = (status, error) => db.batch([
    db.prepare('INSERT INTO events (user_id,kind,detail,at) SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM scheduled_messages WHERE id=? AND status=? AND claim IS ?)').bind(s.user_id, 'error', `返信・予約送信: ${error}`, engine.now(), s.id, s.status, s.claim),
    db.prepare('UPDATE scheduled_messages SET status=?, error=? WHERE id=? AND status=? AND claim IS ?').bind(status, error, s.id, s.status, s.claim),
  ]);
  let msgs = null;
  const before = s.status === 'sending'; // 前の回が届いているかもしれない
  if (s.status === 'waiting') {
    if (s.blocked !== 0) return settle('error', 'ブロックされているため送信できませんでした。');
    try { msgs = await build(engine, await engine.getUser(s.user_id), s); } catch (e) {
      if (e instanceof InputError) return settle('error', e.message);
      throw e; // データベースの一時的な失敗など。まだ送っていないので、次の回でやり直す
    }
  } else if (!s.payload || !s.first_at || now - s.first_at > KEY_LIFE) return settle('unknown', UNKNOWN); // 以前の版で止まった行もここ

  // 先に「送信中」と送る内容を書いてから送る（同時に動いても、書けた1つだけが送る）
  const r = await db.prepare("UPDATE scheduled_messages SET status='sending', claim=?, claimed_at=?, first_at=COALESCE(first_at,?), payload=COALESCE(payload,?), retry_key=COALESCE(retry_key,?) WHERE id=? AND status=? AND claim IS ? RETURNING *")
    .bind(claim, now, now, msgs && JSON.stringify(msgs), crypto.randomUUID(), s.id, s.status, s.claim).first();
  if (!r) return;
  s = r;
  const list = JSON.parse(s.payload);
  for (let i = 1; ; i++) {
    try { await line.push(s.user_id, list, s.retry_key); break; } catch (e) {
      if (e.status === 409) break; // 前の回が受け付けられている
      // 前の回の結果が分からないときは、内容の誤り（400）だけを失敗と決める。混雑などは、届いている可能性が残る
      if (e.status && e.status < 500 && (e.status === 400 || !(before || i > 1))) return settle('error', reason(e));
      if (i === 2) { console.error('reply: LINE の結果が分からない', e.status || e.name); return; } // 「送信中」のまま残し、cron が確かめ直す
    }
  }
  // 記録と「送信済み」は同時に書く。失敗したら「送信中」のまま残り、cron が 409 を受けて書き直す
  const mine = { sql: "EXISTS (SELECT 1 FROM scheduled_messages WHERE id=? AND status='sending' AND claim=?)", binds: [s.id, claim] };
  try {
    await db.batch([...outgoingStatements(db, [s.user_id], list, 'chat', engine.now(), mine),
      db.prepare("UPDATE scheduled_messages SET status='sent', error=NULL WHERE id=? AND status='sending' AND claim=?").bind(s.id, claim)]);
  } catch (e) { console.error('reply record', e?.message); }
}

// 定期実行：時刻が来た予約と、途中で止まったものを送る
export async function sendScheduled(engine) {
  const old = engine.now() - LEASE;
  const due = (await engine.db.prepare(`SELECT s.*, u.blocked FROM scheduled_messages s LEFT JOIN users u ON u.user_id=s.user_id
    WHERE (s.status='waiting' AND s.send_at<=?1) OR (s.status='sending' AND COALESCE(s.claimed_at,s.send_at)<=?2) ORDER BY s.send_at LIMIT 5`).bind(engine.now(), old).all()).results;
  for (const s of due) { try { await dispatch(engine, s); } catch (e) { console.error('sendScheduled', s.id, e?.message); } }
  return due.length;
}
