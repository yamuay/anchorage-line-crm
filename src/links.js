// クリック計測用の短いURL（/l/コード、/l/コード/本人の印）
import { InputError } from './broadcast.js';
import { runRules } from './rules.js';

const CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => CHARS[b % 31]).join('');
const URLS = /https?:\/\/[\w\-.~:/?#@!$&'*+,;=%]+/g;
// 「openExternalBrowser=1」はタップしたURLに付いていないと効かないので、短いURLにも引き継ぐ
const suffix = (url) => (/[?&]openExternalBrowser=1\b/.test(url) ? '?openExternalBrowser=1' : '');

// 本文中のURLを短いURLに置き換える。mode='person' は1人ずつ違うURLにする（[[link:…]] を送信時に埋める）
export function trackBubbles(bubbles, track, publicUrl) {
  const links = new Map();
  const list = bubbles.map((b) => (b.type !== 'text' ? b : { ...b, text: b.text.replace(URLS, (m) => {
    const tail = m.match(/[.,;:!?']+$/)?.[0] || '', url = tail ? m.slice(0, -tail.length) : m;
    if (url.startsWith(`${publicUrl}/`)) return m;
    if (!links.has(url)) links.set(url, newCode());
    const code = links.get(url);
    return (track.mode === 'person' ? `[[link:${code}]]${suffix(url)}` : `${publicUrl}/l/${code}${suffix(url)}`) + tail;
  }) }));
  return { list, links: [...links].map(([url, code]) => ({ url, code })) };
}

// 本人の印：友だちの行番号＋署名。LINEのユーザーIDはURLに出さない
async function sign(secret, rid) {
  if (!secret) throw new Error('LINE_CHANNEL_SECRET がありません');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`link:${rid}`)));
  return [...mac.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const personToken = async (secret, rid) => `${Number(rid).toString(36)}-${await sign(secret, rid)}`;
async function personOf(engine, token) {
  const m = /^([0-9a-z]{1,10})-([0-9a-f]{16})$/.exec(token || '');
  if (!m) return null;
  const rid = Number.parseInt(m[1], 36);
  if ((await sign(engine.env.LINE_CHANNEL_SECRET, rid)) !== m[2]) return null;
  return engine.db.prepare('SELECT * FROM users WHERE rowid=?').bind(rid).first();
}

// LINEなどがリンクの見出しを作るために読みに来るものは、クリックに数えない
const BOT = /bot|crawl|spider|preview|line-poker|facebookexternalhit|slurp|curl|wget/i;

export async function openLink(req, engine, code, token) {
  const link = await engine.db.prepare('SELECT * FROM links WHERE code=?').bind(code).first();
  if (!link) return { res: new Response('リンクが見つかりません', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } }) };
  const res = new Response(null, { status: 302, headers: { location: link.url, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  const ua = req.headers.get('user-agent') || '';
  if (req.method !== 'GET' || !ua || BOT.test(ua)) return { res };
  return { res, after: recordClick(engine, link, token) };
}
async function recordClick(engine, link, token) {
  const { db } = engine, now = engine.now();
  const user = await personOf(engine, token);
  const count = db.prepare('UPDATE links SET clicks=clicks+1, last_at=? WHERE id=?').bind(now, link.id);
  if (!user) { await count.run(); return; }
  const first = await db.prepare('INSERT OR IGNORE INTO link_clicks (link_id,user_id,n,at) VALUES (?,?,0,?)').bind(link.id, user.user_id, now).run();
  await db.batch([count, db.prepare('UPDATE link_clicks SET n=n+1 WHERE link_id=? AND user_id=?').bind(link.id, user.user_id)]);
  // タグとシナリオは、その人の最初のクリックのときだけ
  if (!first.meta?.changes || user.blocked) return;
  if (link.tag || link.scenario) await engine.applyActions(user.user_id, { tagsAdd: link.tag ? [link.tag] : [], start: link.scenario ? [link.scenario] : [] });
  await runRules(engine, user.user_id, 'link', link.code);
}

export async function addLink(db, { label, url }, now) {
  let u; try { u = new URL(String(url || '').trim()); } catch { throw new InputError('https:// で始まるURLを入れてください。'); }
  if (u.protocol !== 'https:' || u.href.length > 2000) throw new InputError('https:// で始まるURLを入れてください。');
  const name = String(label || '').trim().slice(0, 100);
  if (!name) throw new InputError('名前を入れてください（例：駅前チラシ）。');
  await db.prepare('INSERT INTO links (code,url,label,created_at) VALUES (?,?,?,?)').bind(newCode(), u.href, name, now).run();
}
