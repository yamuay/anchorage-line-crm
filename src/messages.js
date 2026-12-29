// トーク履歴の保存と読み出し
import { SCENARIOS as BASE, REPLIES, KEYWORDS } from './config/content.js';
import { SCENARIO_44 } from './config/scenario44.js';

const KINDS = ['text', 'image', 'video', 'sticker', 'template', 'flex', 'imagemap'];

// ボタンの内部キー（r=…）→ 画面に出ていた文言
const LABELS = {};
for (const x of [...Object.values({ ...BASE, 44: SCENARIO_44 }).flatMap((s) => s.steps), ...Object.values(REPLIES), ...Object.values(KEYWORDS)]) {
  for (const m of x.messages || []) if (m.type === 'buttons') for (const [label, key] of m.options) LABELS[key] = label;
}

// LINEに送ったメッセージ → 保存する形
export function outgoingRow(m) {
  const kind = KINDS.includes(m.type) ? m.type : 'other';
  if (kind === 'text') return { kind, body: m.text, media_url: null };
  if (kind === 'image' || kind === 'video') return { kind, body: null, media_url: m.originalContentUrl };
  return { kind, body: JSON.stringify(m), media_url: null };
}

// CRM が知らないボタンの記録の先頭。何を選んだかは data の中身で見分ける（LINE は、画面の文字を知らせない）
const OLD_MARK = '［前のボタン］';
// CRM が送ったボタンか
export const knownButton = (ev) => { const key = new URLSearchParams(ev.postback?.data || '').get('r'); return !!key && Object.hasOwn(REPLIES, key); };

// Webhookのイベント → 保存する形（保存しないものは null）
export function incomingRow(ev) {
  if (ev.type === 'postback') {
    if (ev.postback?.params?.newRichMenuAliasId) return null; // メニューのタブ切替は会話ではない
    // 知らないボタンは自動で応じられないので、ふつうのメッセージとして残し、未読と「未返信」に出す
    if (!knownButton(ev)) return { kind: 'text', body: `${OLD_MARK}${(ev.postback?.data || '').slice(0, 200)}`, media_url: null, read: 0, ext_id: ev.webhookEventId ? `line:${ev.webhookEventId}` : null };
    // ボタンの回答は自動で応答済みなので、未読には数えない
    return { kind: 'postback', body: ev.postback?.data || '', media_url: null, read: 1, ext_id: ev.webhookEventId ? `line:${ev.webhookEventId}` : null };
  }
  if (ev.type !== 'message' || !ev.message) return null;
  const m = ev.message;
  const base = { media_url: null, read: 0, ext_id: m.id ? `line:${m.id}` : null };
  if (m.type === 'text') return { ...base, kind: 'text', body: m.text };
  if ((m.type === 'image' || m.type === 'video') && m.id) return { ...base, kind: m.type, body: null, media_url: `/admin/chat-media/${m.id}` };
  return { ...base, kind: m.type === 'sticker' ? 'sticker' : 'other', body: JSON.stringify(m) };
}

const parse = (s) => { try { return JSON.parse(s) || {}; } catch { return {}; } };

// 一覧や吹き出しに出す文言
export function describe(m) {
  if (m.kind === 'text') return m.body || '';
  if (m.kind === 'image') return '[画像]';
  if (m.kind === 'video') return '[動画]';
  if (m.kind === 'postback') return LABELS[new URLSearchParams(m.body || '').get('r')] || m.body || '[ボタン]';
  const j = parse(m.body);
  if (m.kind === 'sticker') return '[スタンプ]';
  if (j.altText) return j.altText;
  return { audio: '[音声]', file: `[ファイル] ${j.fileName || ''}`, location: `[位置情報] ${j.title || ''} ${j.address || ''}` }[j.type] || m.body || '[メッセージ]';
}
export const stickerId = (m) => { const id = String(parse(m.body).stickerId || ''); return /^\d+$/.test(id) ? id : null; };
export const flexButtons = (m) => (m.kind === 'flex' ? (parse(m.body).contents?.footer?.contents || []).map((c) => c.action?.label).filter(Boolean) : []);

// ---------- 保存 ----------
export async function saveIncoming(db, userId, row, at) {
  const r = await db.prepare('INSERT OR IGNORE INTO messages (user_id, direction, kind, body, media_url, source, at, read, ext_id) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(userId, 'in', row.kind, row.body, row.media_url, 'chat', at, row.read, row.ext_id).run();
  return r.meta?.changes !== 0;
}
export function outgoingStatements(db, userIds, messages, source, at) {
  return messages.map((m) => {
    const row = outgoingRow(m);
    // 一斉配信でも1文で人数分の行を作る
    return db.prepare("INSERT INTO messages (user_id, direction, kind, body, media_url, source, at, read) SELECT value,'out',?,?,?,?,?,1 FROM json_each(?)")
      .bind(row.kind, row.body, row.media_url, source, at, JSON.stringify(userIds));
  });
}

// ---------- 読み出し ----------
export async function unreadCount(db) {
  return (await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE direction='in' AND read=0").first())?.n || 0;
}
// お客様から届いたことのある人の一覧（未読の多い順 → 新しい順）。友だちに未登録の人（履歴だけ先に取り込んだ人）は出さない
export async function inbox(db, { limit, offset }) {
  return (await db.prepare(`SELECT m.user_id, m.at, m.kind, m.body, u.display_name, u.blocked, u.store, u.member,
      (SELECT COUNT(*) FROM messages r WHERE r.user_id=u.user_id AND r.direction='in' AND r.read=0) AS unread
    FROM users u CROSS JOIN messages m ON m.id=(SELECT id FROM messages WHERE user_id=u.user_id AND direction='in' ORDER BY at DESC, id DESC LIMIT 1)
    ORDER BY unread DESC, m.at DESC LIMIT ? OFFSET ?`).bind(limit, offset).all()).results;
}
// 1人分のトーク。before（"時刻.id"）より古いものを、古い順に並べて返す
export async function thread(db, userId, { before, limit }) {
  const [at, id] = /^\d+\.\d+$/.test(before || '') ? before.split('.').map(Number) : [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
  const rows = (await db.prepare('SELECT * FROM messages WHERE user_id=? AND (at<? OR (at=? AND id<?)) ORDER BY at DESC, id DESC LIMIT ?')
    .bind(userId, at, at, id, limit + 1).all()).results;
  const older = rows.length > limit;
  const list = rows.slice(0, limit);
  const last = list.at(-1);
  return { list: list.reverse(), older: older ? `${last.at}.${last.id}` : null };
}
export async function markRead(db, userId) {
  await db.prepare("UPDATE messages SET read=1 WHERE user_id=? AND direction='in' AND read=0").bind(userId).run();
  // 読んだ後に届いたものは、すぐ通知する
  await db.prepare('UPDATE users SET notified_at=NULL WHERE user_id=? AND notified_at IS NOT NULL').bind(userId).run();
}

// ---------- お客様が送った画像・動画（管理画面だけで表示） ----------
const mediaKey = (id) => `chat/${id}`; // /media/ は「/」を含むキーを返さないので公開されない
const SAFE_TYPE = /^(image\/(jpeg|png|gif|webp)|video\/mp4)$/;

export async function storeContent(env, line, id) {
  if (!env.MEDIA) return false;
  if (await env.MEDIA.head(mediaKey(id))) return true;
  if (!/^\d+$/.test(id)) return false; // プロラインから移した分（p-…）はR2にあるものだけ
  const res = await line.content(id);
  if (!res) return false;
  await env.MEDIA.put(mediaKey(id), res.body, { httpMetadata: { contentType: res.headers.get('content-type') || 'application/octet-stream' } });
  return true;
}
export async function deleteContent(env, id) { if (env.MEDIA) await env.MEDIA.delete(mediaKey(id)); }

export async function serveContent(req, env, line, id) {
  const none = (status = 404) => new Response('画像・動画を取得できませんでした', { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  // 受信時に取れなかったもの（動画の変換待ちなど）は、開いたときに取り直す
  try { if (!(await storeContent(env, line, id))) return none(); } catch { return none(); }
  const ranged = req.headers.has('range');
  let obj;
  try { obj = await env.MEDIA.get(mediaKey(id), ranged ? { range: req.headers } : undefined); } catch { return none(416); }
  if (!obj) return none();
  const type = (obj.httpMetadata?.contentType || '').split(';')[0];
  const headers = { 'content-type': SAFE_TYPE.test(type) ? type : 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600', 'accept-ranges': 'bytes' };
  if (ranged && obj.range) {
    const offset = obj.range.suffix != null ? obj.size - obj.range.suffix : obj.range.offset || 0;
    const length = obj.range.suffix ?? obj.range.length ?? obj.size - offset;
    return new Response(obj.body, { status: 206, headers: { ...headers, 'content-range': `bytes ${offset}-${offset + length - 1}/${obj.size}`, 'content-length': String(length) } });
  }
  return new Response(obj.body, { headers });
}
