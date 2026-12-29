// プロラインの書き出しデータ → CRMのデータへの変換（通信も書き込みもしない）
import { createHash } from 'node:crypto';
import { STORES } from '../../src/config/content.js';
import { IMPORT_COLS } from '../../src/importer.js';
import { MEDIA_FILES } from '../../src/media-files.js';

export const MAX_SQL = 80_000; // D1の1文の上限（100KB）より小さくする
const STORE_BY_TAG = Object.fromEntries(Object.entries(STORES).map(([k, s]) => [s.tag, k]));
const LIVE_TAGS = new Set([...Object.keys(STORE_BY_TAG), 'メンバー', 'アクティブ', '見込み客', '商圏外']);

export const lineIdOf = (profileUrl) => String(profileUrl || '').match(/image_(U[0-9a-f]{32})(?![0-9a-f])/)?.[1] ?? null;
export const isProlineS3 = (url) => /^https:\/\/autolinejp\.s3[.\w-]*\.amazonaws\.com\//.test(url || '');
// 動画は閲覧のたびに署名が変わるCDNのURLで入っているため、元の保存先のURLにそろえる（署名には期限もある）
export function sourceUrl(url) {
  if (!url) return null;
  try { const u = new URL(url); return u.host === 'd2a8kcw5kcby7.cloudfront.net' ? `https://autolinejp.s3.amazonaws.com${u.pathname}` : url; } catch { return null; }
}
export const mediaId = (url) => `p-${createHash('sha256').update(url).digest('hex').slice(0, 32)}`;

// "YYYY/MM/DD HH:mm:ss"（日本時間） → epoch ms
export function parseJst(s) {
  const m = String(s || '').match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const [, y, mo, d, h, mi, se] = m.map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, se || 0) - 9 * 3600e3;
}

// 履歴の日時。取り込み・動きがあった人・再開位置で、必ず同じ決め方を使う
export const timeOf = (m) => parseJst(m.created_at) ?? parseJst(m.sended_at);

// 届いたもの(in) / 送ったもの(out)。reply_to は 1=お客様から、0=スタッフの返信、なし=自動配信・自動応答
// （#キーワードの発言はすべて 1、応答メッセージの文はすべて「なし」であることを実データで確認）
export const directionOf = (m) => (m.reply_to === 1 || m.webhook_history_id ? 'in' : 'out');

const obj = (v) => { if (v && typeof v === 'object') return v; try { const j = JSON.parse(v); return j && typeof j === 'object' ? j : null; } catch { return null; } };
// 画像・動画の置き場所。src はコピー元（D1には入れない）
function mediaOf(original, direction) {
  const url = sourceUrl(original), name = url?.split('/').pop();
  if (direction === 'out' && MEDIA_FILES.includes(name)) return { media_url: `/media/${name}` }; // 配信用にコピー済みのもの
  if (isProlineS3(url)) return { media_url: `/admin/chat-media/${mediaId(url)}`, src: url };
  return { media_url: /^https:\/\//.test(url || '') ? url : null };
}
export function convertMessage(m, object = m.message_object) {
  const at = timeOf(m);
  if (at == null) return null;
  const row = { direction: directionOf(m), kind: 'other', body: null, media_url: null, at };
  const content = typeof m.content === 'string' ? m.content : m.content == null ? '' : JSON.stringify(m.content);
  const type = m.message_type;
  if (type === 'text') return { ...row, kind: 'text', body: content };
  if ((type === 'image' || type === 'video') && m.file_url) {
    return { ...row, kind: type, ...mediaOf(m.file_url, row.direction) };
  }
  if ((type === 'stamp' || type === 'sticker') && m.stamp_id) return { ...row, kind: 'sticker', body: JSON.stringify({ type: 'sticker', packageId: m.stamp_package_id, stickerId: m.stamp_id }) };
  const kind = ['template', 'flex', 'imagemap'].includes(type) ? type : 'other';
  // message_object は先頭6000字で切れていることがあるため、読めないときは文言だけ残す
  const full = obj(object);
  // リッチ画像は画像への参照だけ、カードは本文とボタン名だけを残す（同じものが何万件もあるため）
  if (kind === 'imagemap' && full?.baseUrl) return { ...row, kind, body: JSON.stringify({ type: 'imagemap', altText: '[リッチ画像]' }), ...mediaOf(full.baseUrl, row.direction) };
  const columns = full?.template?.columns;
  if (kind === 'template' && Array.isArray(columns)) {
    const text = columns.map((c) => [...(c.body?.contents || []).map((x) => x?.text), ...(c.footer?.contents || []).map((x) => x?.action?.label && `［${x.action.label}］`)].filter(Boolean).join('\n')).filter(Boolean).join('\n');
    if (text) return { ...row, kind, body: JSON.stringify({ type: 'template', altText: text }) };
  }
  return { ...row, kind, body: JSON.stringify(full && (full.altText || full.type) ? full : { type: type || 'other', altText: content.slice(0, 2000) || m.file_name || { imagemap: '[リッチ画像]', template: '[カード・ボタン]' }[type] || `[${type || 'メッセージ'}]` }) };
}

export function convertContact(c, lineId, firstAt) {
  const names = (c.tags || []).map((t) => (typeof t === 'string' ? t : t.name));
  const stores = [...new Set(names.filter((t) => STORE_BY_TAG[t]))];
  const member = names.includes('メンバー');
  const issues = [];
  if (stores.length > 1) issues.push('店舗タグが2つ以上');
  if (member && names.includes('見込み客')) issues.push('メンバーと見込み客の両方');
  const store = stores.length === 1 ? STORE_BY_TAG[stores[0]] : null; // 2店舗以上は自動で決めない
  return {
    user: {
      user_id: lineId, display_name: c.displayName_edited || c.displayName || null, followed_at: firstAt ?? null,
      blocked: c.is_follow ? 0 : 1, store, member: member ? 1 : 0,
      rich_menu: member ? (store ? STORES[store].menu : null) : 'prospect_trial',
    },
    tags: [...new Set(names)].filter((t) => LIVE_TAGS.has(t) && !(stores.length > 1 && STORE_BY_TAG[t])),
    dropped: [...new Set(names)].filter((t) => !LIVE_TAGS.has(t)),
    issues,
  };
}

// 書き出しデータ全体を変換する。idMap: プロラインID → LINEユーザーID（照合で決まった分）
// extra: 導入前からの友だち [{ user_id, display_name }]
// objects: リッチ画像・カードの中身の補足 { templates: { テンプレートID: JSON }, rooms: { 友だちID: { 元の配列での位置: { id, mo } } } }
export function convertAll(data, { idMap = {}, extra = [], objects = {} } = {}) {
  const objectFor = (c, m, i) => {
    if (obj(m.message_object)) return m.message_object;
    const own = objects.rooms?.[c.id]?.[i];
    if (own && own.id !== m.id) r.objectMismatch++; // 別の書き出しの補足を混ぜない
    else if (own && obj(own.mo)) return own.mo;
    return objects.templates?.[m.message_template_id];
  };
  const r = { users: [], tags: [], messages: [], media: new Map(), unresolved: [], review: [], duplicates: [], badMessages: 0, dropped: {}, orphanRooms: 0, objectMismatch: 0 };
  const seen = new Set(), ext = new Set(), contactIds = new Set();
  for (const c of data.contacts) {
    contactIds.add(c.id);
    // 新しい順で入っていても、同じ秒の並びが逆にならないようにする
    const src = (data.rooms?.[c.id] || []).map((m, i) => [m, i]);
    const room = src.length > 1 && src[0][0].created_at > src.at(-1)[0].created_at ? src.reverse() : src;
    const rows = [];
    for (const [m, i] of room) { const x = convertMessage(m, objectFor(c, m, i)); if (!x) { r.badMessages++; continue; } rows.push([x, m]); }
    rows.sort((a, b) => a[0].at - b[0].at);
    // プロラインのメッセージIDは取得のたびに変わるため使わない。友だちID＋日時＋同じ秒の中の順番なら、取り直しても同じになる
    let last = null, nth = 0;
    for (const [x] of rows) { nth = x.at === last ? nth + 1 : 0; last = x.at; x.ext_id = `proline:${c.id}:${x.at}:${nth}`; }
    const lineId = lineIdOf(c.profile_url) || idMap[c.id] || null;
    if (!lineId) { r.unresolved.push({ id: c.id, displayName: c.displayName, is_follow: !!c.is_follow, messages: rows.length }); continue; }
    const first = !seen.has(lineId);
    if (first) {
      seen.add(lineId);
      const u = convertContact(c, lineId, rows[0]?.[0].at);
      r.users.push(u.user);
      for (const tag of u.tags) r.tags.push([lineId, tag]);
      for (const t of u.dropped) r.dropped[t] = (r.dropped[t] || 0) + 1;
      if (u.issues.length) r.review.push({ id: c.id, user_id: lineId, displayName: c.displayName, issues: u.issues, tags: c.tags });
    } else r.duplicates.push({ id: c.id, user_id: lineId, displayName: c.displayName }); // 同じ人の2件目は履歴だけ合わせる
    for (const [{ src, ...x }] of rows) {
      if (ext.has(x.ext_id)) continue;
      ext.add(x.ext_id);
      r.messages.push({ user_id: lineId, ...x });
      if (src) {
        const id = mediaId(src);
        r.media.set(id, { url: src, kind: x.kind, incoming: r.media.get(id)?.incoming || x.direction === 'in' });
      }
    }
  }
  for (const id of Object.keys(data.rooms || {})) if (!contactIds.has(id)) r.orphanRooms++;
  r.extra = 0;
  for (const e of extra) if (!seen.has(e.user_id)) {
    seen.add(e.user_id); r.extra++;
    r.users.push({ user_id: e.user_id, display_name: e.display_name ?? null, followed_at: null, blocked: 0, store: null, member: 0, rich_menu: null });
  }
  return r;
}

const q = (v) => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll('\0', '').replaceAll("'", "''")}'`);
// 1文が上限を超えないように行をまとめる。すでにある行は上書きしない（何度流しても同じ結果）
export function* inserts(table, cols, rows) {
  const head = `INSERT OR IGNORE INTO ${table} (${cols.join(',')}) VALUES\n`;
  let buf = [], size = Buffer.byteLength(head);
  for (const row of rows) {
    const v = `(${cols.map((c) => q(row[c])).join(',')})`, n = Buffer.byteLength(v) + 2;
    if (buf.length && size + n > MAX_SQL) { yield `${head}${buf.join(',\n')};\n`; buf = []; size = Buffer.byteLength(head); }
    buf.push(v); size += n;
  }
  if (buf.length) yield `${head}${buf.join(',\n')};\n`;
}
export function* toSql(r, now) {
  yield* inserts('users', ['user_id', 'display_name', 'followed_at', 'blocked', 'store', 'member', 'rich_menu', 'updated_at'], r.users.map((u) => ({ ...u, updated_at: now })));
  yield* inserts('user_tags', ['user_id', 'tag'], r.tags.map(([user_id, tag]) => ({ user_id, tag })));
  yield* inserts('messages', ['user_id', 'direction', 'kind', 'body', 'media_url', 'source', 'at', 'read', 'ext_id'], r.messages.map((m) => ({ ...m, source: 'proline', read: 1 })));
}

// 毎日少しずつ取り込むためのファイルに分ける（src/importer.js が読む）。1ファイル500件・400KBまで
export function* chunks(messages, { max = 500, bytes = 400_000 } = {}) {
  let buf = [], size = 2;
  for (const m of messages) {
    const s = JSON.stringify(IMPORT_COLS.map((c) => (typeof m[c] === 'string' ? m[c].replaceAll('\0', '') : m[c] ?? null))), n = Buffer.byteLength(s) + 1;
    if (buf.length && (buf.length >= max || size + n > bytes)) { yield { n: buf.length, json: `[${buf.join(',')}]` }; buf = []; size = 2; }
    buf.push(s); size += n;
  }
  if (buf.length) yield { n: buf.length, json: `[${buf.join(',')}]` };
}

// 前に取り込んだ履歴（IMPORT_COLS の順の配列）に無いものだけを選ぶ。
// 識別キーの末尾は「同じ秒の中の何番目か」なので、番号だけでは、後から増えた・並びが変わった履歴を取りちがえる。
// 秒ごとに中身で前の分と組にし、残ったものに新しい番号を付ける。前の分にあって今回に無いものは、その識別キーを lost に入れる
// （書き出しが欠けている・消された・書き換わったときに出る。1 件でもあれば、確かめるまで進まない）
export function freshMessages(messages, prevRows) {
  const second = (id) => id.slice(0, id.lastIndexOf(':')), nth = (id) => Number(id.slice(id.lastIndexOf(':') + 1));
  // リッチ画像やカードの本文は、書き出し方で変わる（12/19 は中身の補足を別に取った）ので、種類だけを比べる。スタンプは番号まで比べる
  const sig = (m) => JSON.stringify([m.direction, m.kind, ['text', 'sticker'].includes(m.kind) ? m.body ?? null : ['image', 'video'].includes(m.kind) ? m.media_url ?? null : null]);
  const group = (list) => { const g = new Map(); for (const m of list) { const k = second(m.ext_id); if (!g.has(k)) g.set(k, []); g.get(k).push(m); } return g; };
  const prev = group(new Map(prevRows.map((r) => [r[IMPORT_COLS.indexOf('ext_id')], r])).values().map((r) => Object.fromEntries(IMPORT_COLS.map((c, i) => [c, r[i]]))));
  const now = group(messages), fresh = [];
  const lost = [];
  for (const [k, old] of prev) if (!now.has(k)) lost.push(...old.map((o) => o.ext_id));
  for (const [k, list] of now) {
    const old = prev.get(k);
    if (!old) { fresh.push(...list); continue; }
    const left = [...old];
    const rest = list.filter((m) => { const i = left.findIndex((o) => sig(o) === sig(m)); if (i < 0) return true; left.splice(i, 1); return false; });
    lost.push(...left.map((o) => o.ext_id));
    let next = Math.max(...old.map((o) => nth(o.ext_id)));
    for (const m of rest) fresh.push({ ...m, ext_id: `${k}:${++next}` });
  }
  // 名前で結び付けた相手（LINE の ID）が変わった人。前の分は、前の相手の履歴として入っている
  // （前の分に ID が 2 つ以上混ざることもあるので、全部と比べる。フォルダを読む順番では変わらない）
  const is = new Map(messages.map((m) => [m.ext_id.split(':')[1], m.user_id])), was = new Set([...prev.values()].flat().map((m) => `${m.ext_id.split(':')[1]} ${m.user_id}`));
  const moved = [...was].map((x) => x.split(' ')).filter(([id, before]) => is.has(id) && is.get(id) !== before).map(([id, before]) => ({ id, before, after: is.get(id) }));
  return { fresh, lost, moved };
}

// 名前での照合。両側で1人ずつだけのときに限って結び付ける
export function matchByName(unresolved, candidates) {
  const group = (list, f) => { const g = new Map(); for (const x of list) { const k = (f(x) || '').normalize('NFKC').trim(); if (!g.has(k)) g.set(k, []); g.get(k).push(x); } return g; };
  const a = group(unresolved, (x) => x.displayName), b = group(candidates, (x) => x.display_name);
  const idMap = {}, ambiguous = [], used = new Set(), held = new Set();
  for (const [name, us] of a) {
    const cs = b.get(name) || [];
    const live = us.filter((u) => u.is_follow); // ブロック中の人はLINEの友だち一覧に出ない
    if (!name || !live.length || !cs.length) continue;
    if (us.length === 1 && cs.length === 1) { idMap[us[0].id] = cs[0].user_id; used.add(cs[0].user_id); }
    else { ambiguous.push({ name, proline: us, line: cs }); cs.forEach((c) => held.add(c.user_id)); }
  }
  return { idMap, ambiguous, extra: candidates.filter((c) => !used.has(c.user_id) && !held.has(c.user_id)), held: held.size };
}
