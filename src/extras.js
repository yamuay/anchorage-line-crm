// 未返信一覧・予約送信（1人あて）・キーワード・通数・集計
import { InputError } from './broadcast.js';
import { cleanMedia } from './reply-client.js';
import { KEYWORDS, STORES } from './config/content.js';

const DAY = 24 * 3600e3;
// 画面の日時（日本時間）→ epoch ms
export const parseLocal = (s) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s || '') ? Date.parse(`${s}:00+09:00`) : NaN);
export function checkSendAt(s, now) {
  const at = parseLocal(s);
  if (!Number.isFinite(at)) throw new InputError('予約する日時を選んでください。');
  if (at < now + 60e3) throw new InputError('予約する日時は、今より後にしてください。');
  if (at > now + 366 * DAY) throw new InputError('予約できるのは1年先までです。');
  return at;
}

// ---------- 未返信 ----------
// お客様の発言のうち、その後にスタッフの返信がないもの（30日以内）。自動応答・自動配信は返信に数えない。
// プロラインの履歴は手動と自動を見分けられないため、プロラインからの送信は返信とみなす
export async function waiting(db, now, rules = []) {
  const rows = (await db.prepare(`SELECT m.user_id, m.at, m.kind, m.body, u.display_name, u.store, u.member, u.blocked FROM users u
    CROSS JOIN messages m ON m.user_id=u.user_id AND m.direction='in' AND m.at>MAX(?, COALESCE(u.handled_at,0))
    WHERE u.blocked=0 AND m.kind<>'postback' AND NOT EXISTS (SELECT 1 FROM messages o WHERE o.user_id=m.user_id AND o.at>=m.at AND o.direction='out' AND o.source IN ('chat','proline'))
    ORDER BY m.at LIMIT 2000`).bind(now - 30 * DAY).all()).results;
  const people = new Map();
  for (const r of rows) {
    if (r.kind === 'text' && exactKeyword((r.body || '').trim(), rules)) continue; // 自動応答で済むもの
    const p = people.get(r.user_id);
    if (p) { p.n++; p.kind = r.kind; p.body = r.body; } else people.set(r.user_id, { ...r, since: r.at, n: 1 });
  }
  return [...people.values()];
}

// ---------- キーワード応答 ----------
export const keywordRules = async (db) => (await db.prepare('SELECT * FROM keyword_rules ORDER BY keyword').all()).results;
const norm = (s) => s.replaceAll('＃', '#');
const exactKeyword = (text, rules) => Object.hasOwn(KEYWORDS, text) || rules.some((r) => r.body && norm(r.keyword) === norm(text));
const action = (r) => (r.body ? { messages: [{ type: 'text', text: r.body }] } : KEYWORDS[r.keyword]);
// 完全一致 → 部分一致（長いキーワードを優先）の順に探す。partial のときは質問の可能性があるので、スタッフにも通知する
export function findKeyword(text, rules) {
  if (!text) return null;
  const own = rules.find((r) => r.body && norm(r.keyword) === norm(text));
  if (own) return { k: action(own), partial: false };
  if (Object.hasOwn(KEYWORDS, text)) return { k: KEYWORDS[text], partial: false };
  const hit = rules.filter((r) => r.match === 'partial' && norm(text).includes(norm(r.keyword)) && action(r)).sort((a, b) => b.keyword.length - a.keyword.length)[0];
  return hit ? { k: action(hit), partial: true } : null;
}
// 入会申込のキーワードは、誤って申込の案内が始まらないよう完全一致だけにする
export const canPartial = (k) => Object.hasOwn(KEYWORDS, k) && k.startsWith('#');
export async function saveKeyword(db, { keyword, match, body }, now) {
  const k = String(keyword || '').trim(), m = match === 'partial' ? 'partial' : 'exact', builtin = Object.hasOwn(KEYWORDS, k);
  if (k.length < 2 || k.length > 50) throw new InputError('キーワードは2〜50文字にしてください。');
  const text = builtin ? null : String(body || '').trim();
  if (builtin && m === 'partial' && !canPartial(k)) throw new InputError('このキーワードは完全一致だけです。');
  if (!builtin && (!text || text.length > 4500)) throw new InputError('返信の本文を入れてください（4500文字まで）。');
  await db.prepare('INSERT INTO keyword_rules (keyword,match,body,updated_at) VALUES (?,?,?,?) ON CONFLICT(keyword) DO UPDATE SET match=excluded.match, body=excluded.body, updated_at=excluded.updated_at').bind(k, m, text, now).run();
}

// ---------- 1人あての予約送信 ----------
// 途中で止まった「送信中」は、STUCK のあと同じキーで送り直す（LINE は同じキーを24時間覚えていて、届いていれば 409 を返す）
const STUCK = 15 * 60e3, KEY_LIFE = 23 * 3600e3;
export async function sendScheduled(engine) {
  const { db, line } = engine;
  const due = (await db.prepare("SELECT s.*, u.blocked FROM scheduled_messages s LEFT JOIN users u ON u.user_id=s.user_id WHERE (s.status='waiting' AND s.send_at<=?1) OR (s.status='sending' AND s.claimed_at<=?2) ORDER BY s.send_at LIMIT 5").bind(engine.now(), engine.now() - STUCK).all()).results;
  for (const s of due) {
    // 先に「送信中」にしてから送る（同時に動いても二重に送らない）
    const r = await db.prepare("UPDATE scheduled_messages SET status='sending', retry_key=COALESCE(retry_key,?), claimed_at=? WHERE id=? AND status=? AND claimed_at IS ? RETURNING retry_key").bind(crypto.randomUUID(), engine.now(), s.id, s.status, s.claimed_at).first();
    if (!r) continue;
    const fail = (m) => db.batch([db.prepare("UPDATE scheduled_messages SET status='error', error=? WHERE id=?").bind(m.slice(0, 500), s.id), engine.logStatement(s.user_id, 'error', `予約送信: ${m}`)]);
    if (s.blocked !== 0) { await fail('ブロックされているため送信できませんでした。'); continue; }
    if (s.status === 'sending' && engine.now() - s.send_at > KEY_LIFE) { await fail('途中で止まり、届いたか確認できません。トークを見て、必要なら送り直してください。'); continue; }
    const key = r.retry_key;
    try {
      const msgs = await engine.replyMessages(await engine.getUser(s.user_id), { ...s, media: cleanMedia(s.media) });
      try { await line.push(s.user_id, msgs, key); } catch (e) {
        if (e.status && e.status < 500) { if (e.status !== 409) throw e; } else { try { await line.push(s.user_id, msgs, key); } catch (e2) { if (e2.status !== 409) throw e2; } }
      }
      await engine.record([s.user_id], msgs, 'chat', [db.prepare("UPDATE scheduled_messages SET status='sent' WHERE id=?").bind(s.id)]);
    } catch (e) { await fail(e.message); }
  }
  return due.length;
}

// ---------- 今月の通数 ----------
export async function quota(line) {
  if (!line.quota) return null;
  try { return await line.quota(); } catch { return null; }
}

// ---------- 月別の集計 ----------
export async function monthly(db, now) {
  const jst = new Date(now + 9 * 3600e3), from = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() - 5, 1) - 9 * 3600e3;
  const m = (c) => `strftime('%Y-%m', ${c}/1000+32400, 'unixepoch')`;
  const done = Object.values(STORES).map((s) => s.done);
  const rows = (await db.prepare(`SELECT 'added' AS k, ${m('followed_at')} AS m, COUNT(*) AS n FROM users WHERE followed_at>=?1 GROUP BY 2
    UNION ALL SELECT 'blocked', ${m('at')}, COUNT(DISTINCT user_id) FROM events WHERE kind='unfollow' AND at>=?1 GROUP BY 2
    UNION ALL SELECT 'trial', ${m('issued_at')}, COUNT(DISTINCT user_id) FROM coupons WHERE kind='trial' AND issued_at>=?1 GROUP BY 2
    UNION ALL SELECT 'trial_used', ${m('used_at')}, COUNT(DISTINCT user_id) FROM coupons WHERE kind='trial' AND used_at>=?1 GROUP BY 2
    UNION ALL SELECT 'joined', ${m('at')}, COUNT(DISTINCT user_id) FROM events WHERE kind='enroll' AND at>=?1 AND detail IN (${done.map((d) => `'${d}'`).join(',')}) GROUP BY 2`).bind(from).all()).results;
  return Array.from({ length: 6 }, (_, i) => {
    const key = new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() - i, 1)).toISOString().slice(0, 7);
    return { month: key, ...Object.fromEntries(['added', 'blocked', 'trial', 'trial_used', 'joined'].map((k) => [k, rows.find((r) => r.k === k && r.m === key)?.n || 0])) };
  });
}
