// 管理画面のログイン。オーナーは ADMIN_PASSWORD、スタッフは自分のIDとパスワード
import { InputError } from './broadcast.js';

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export async function authenticate(req, env, db) {
  const h = req.headers.get('authorization') || '';
  if (!h.startsWith('Basic ') || !env.ADMIN_PASSWORD) return null;
  let raw; try { raw = new TextDecoder().decode(Uint8Array.from(atob(h.slice(6)), (c) => c.charCodeAt(0))); } catch { return null; }
  const i = raw.indexOf(':'); if (i < 0) return null;
  const login = raw.slice(0, i), pass = raw.slice(i + 1);
  if (same(await sha(pass), await sha(env.ADMIN_PASSWORD))) return { role: 'owner', name: 'オーナー' };
  if (!/^[a-z0-9_-]{3,30}$/.test(login)) return null;
  const s = await db.prepare('SELECT * FROM staff WHERE login=?').bind(login).first();
  return s && same(await sha(`${s.salt}:${pass}`), s.hash) ? { role: s.role === 'owner' ? 'owner' : 'staff', name: s.name } : null;
}

// パスワードの総当たりを止める（STEP-003）。同じ接続元から15分に10回まちがえたら、その回の始まりから15分ログインできない。
// - 失敗したときだけ D1 に書く。成功しても記録は消さない（正しいパスワードを混ぜて数え直させない）
// - 数えるのは1つの SQL でまとめて行う（同時に来た失敗も取りこぼさない。Codex A1 指摘1）
// - IPv6 は /64 ごとにまとめる（同じ回線の中でアドレスを変えて試せないように）
// - 15分の間に失敗している接続元が maxKeys を超えたら、多くの所からの攻撃とみなし、記録の無い接続元は
//   パスワードを確かめる前に断る（D1 の書き込みの無料枠を守る。Codex A1 指摘3）。記録は cron で消す
// - D1 が読めないときは、制限なしでログインの確認だけ行う（管理画面に入れなくならないように。Codex A1 指摘2）
export const LOGIN_LIMIT = { max: 10, windowMs: 15 * 60e3, maxKeys: 30 };

// 接続元のキー。IPv4 はそのまま、IPv6 は先頭 4 グループ（/64）。無い・読めないときは 'none'
export function clientKey(req) {
  const ip = String(req.headers.get('cf-connecting-ip') || '').trim().toLowerCase();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip;
  if (/^[0-9a-f:.]+$/.test(ip) && ip.includes(':')) {
    const [head, tail] = ip.split('::');
    const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
    const groups = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
    if (groups.length >= 4 && groups.slice(0, 4).every((g) => /^[0-9a-f]{1,4}$/.test(g))) return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
  }
  return 'none';
}

const RECORD = `INSERT INTO login_failures (ip, count, first_at) VALUES (?1, 1, ?2)
  ON CONFLICT(ip) DO UPDATE SET
    count    = CASE WHEN first_at <= ?2 - ?3 THEN 1 ELSE count + 1 END,
    first_at = CASE WHEN first_at <= ?2 - ?3 THEN ?2 ELSE first_at END`;

// 戻り値: { me } ログインできた／{ me: null } 認証が必要／{ locked: 残りミリ秒 } しばらくログインできない
export async function login(req, env, db, now) {
  const hasAuth = (req.headers.get('authorization') || '').startsWith('Basic ');
  if (!hasAuth) return { me: null }; // ブラウザが最初に聞きに来るときは、まだ数えない
  const { max, windowMs, maxKeys } = LOGIN_LIMIT, key = clientKey(req);
  try {
    const r = await db.prepare('SELECT count, first_at FROM login_failures WHERE ip=?').bind(key).first();
    const live = r && now - r.first_at < windowMs;
    if (live && r.count >= max) return { locked: r.first_at + windowMs - now };
    if (!live) {
      const { n } = await db.prepare('SELECT COUNT(*) AS n FROM login_failures WHERE first_at > ?').bind(now - windowMs).first();
      if (n >= maxKeys) return { locked: windowMs };
    }
  } catch (e) {
    console.error('login limit unavailable', e?.message || e);
    return { me: await authenticate(req, env, db) };
  }
  const me = await authenticate(req, env, db);
  if (me) return { me };
  try { await db.prepare(RECORD).bind(key, now, windowMs).run(); } catch (e) { console.error('login limit record failed', e?.message || e); }
  return { me: null };
}

// 期限の切れた記録を消す（cron から呼ぶ）
export async function cleanLoginFailures(db, now) {
  await db.prepare('DELETE FROM login_failures WHERE first_at <= ?').bind(now - LOGIN_LIMIT.windowMs).run();
}

// パスワードは本人に選ばせず、推測できない長さ（約119ビット）で作る。だから1回のハッシュで足り、無料プランの処理時間にも収まる
const CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const newPassword = () => { let s = ''; while (s.length < 24) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && s.length < 24) s += CHARS[b % 31]; return s; };
const secret = async () => { const password = newPassword(), salt = hex(crypto.getRandomValues(new Uint8Array(16))); return { password, salt, hash: await sha(`${salt}:${password}`) }; };

// ログインIDを決めていないときは staff01, staff02 … の空いている番号にする
export async function nextLogin(db) {
  const used = new Set((await db.prepare("SELECT login FROM staff WHERE login LIKE 'staff%'").all()).results.map((r) => r.login));
  for (let i = 1; ; i++) { const id = `staff${String(i).padStart(2, '0')}`; if (!used.has(id)) return id; }
}
// 友だちから選んだとき（user）は、名前をその人のLINE名にする
export async function addStaff(db, { login, name, role, user, notify }, now) {
  const friend = user ? await db.prepare('SELECT user_id, display_name FROM users WHERE user_id=?').bind(user).first() : null;
  if (user && !friend) throw new InputError('友だちが見つかりません。');
  if (friend && await db.prepare('SELECT id FROM staff WHERE user_id=?').bind(user).first()) throw new InputError('この人は、すでに追加されています。');
  const id = String(login || '').trim().toLowerCase() || await nextLogin(db), label = String(name || friend?.display_name || '').trim().slice(0, 50);
  if (!/^[a-z0-9_-]{3,30}$/.test(id)) throw new InputError('ログインIDは、半角の英小文字・数字・「-」「_」で3〜30文字にしてください。');
  if (!label) throw new InputError('名前を入れてください。');
  const s = await secret();
  const r = await db.prepare('INSERT OR IGNORE INTO staff (login,name,role,salt,hash,user_id,created_at) VALUES (?,?,?,?,?,?,?)').bind(id, label, role === 'owner' ? 'owner' : 'staff', s.salt, s.hash, friend?.user_id ?? null, now).run();
  if (!r.meta?.changes) throw new InputError('このログインIDは、すでに使われています。');
  if (friend) await db.prepare('UPDATE users SET notify=? WHERE user_id=?').bind(notify ? 1 : 0, friend.user_id).run();
  return { login: id, password: s.password };
}
// スタッフの候補を友だちから探す。検索しないときは「スタッフ」タグの人を出す
export async function staffCandidates(db, q) {
  const word = String(q || '').trim().slice(0, 50);
  const where = word ? "u.display_name LIKE ? ESCAPE '\\'" : "u.user_id IN (SELECT user_id FROM user_tags WHERE tag=?)";
  return (await db.prepare(`SELECT u.user_id, u.display_name, u.store, s.login FROM users u LEFT JOIN staff s ON s.user_id=u.user_id WHERE ${where} ORDER BY u.display_name LIMIT 20`)
    .bind(word ? `%${word.replace(/[\\%_]/g, '\\$&')}%` : 'スタッフ').all()).results;
}
// 候補のアイコン。LINEから取るだけで保存しない
export async function withIcons(line, list) {
  return Promise.all(list.map(async (u) => { try { const p = (await line.profile(u.user_id)).pictureUrl; return { ...u, icon: /^https:\/\//.test(p || '') ? p : null }; } catch { return u; } }));
}
const linked = async (db, id) => (await db.prepare('SELECT s.login, s.name, u.user_id, u.blocked FROM staff s JOIN users u ON u.user_id=s.user_id WHERE s.id=?').bind(id).first()) || (() => { throw new InputError('LINEの友だちとつながっていないスタッフです。'); })();
export async function setNotify(db, id, on) {
  const s = await linked(db, id);
  await db.prepare('UPDATE users SET notify=? WHERE user_id=?').bind(on ? 1 : 0, s.user_id).run();
  return `${s.name}さんの新着通知を${on ? 'オン' : 'オフ'}にしました。`;
}
// ログインIDとURLだけを本人のLINEへ送る。パスワードは送らない
export async function sendLogin(engine, id) {
  const s = await linked(engine.db, id);
  if (s.blocked) throw new InputError('ブロックされているため送信できません。');
  try { await engine.line.push(s.user_id, [{ type: 'text', text: `アンカレ・ステップのログイン案内\n\nURL：${engine.publicUrl}/admin\nログインID：${s.login}\n\nパスワードは、管理者から直接お伝えします。` }]); } catch (e) { throw new InputError(`送信できませんでした。${e.message}`); }
  return `${s.name}さんのLINEに、URLとログインIDを送りました。`;
}
export async function resetStaff(db, id) {
  const s = await secret();
  const r = await db.prepare('UPDATE staff SET salt=?, hash=? WHERE id=? RETURNING login').bind(s.salt, s.hash, id).first();
  if (!r) throw new InputError('スタッフが見つかりません。');
  return { login: r.login, password: s.password };
}

// スタッフにできないこと：一斉配信の本送信・取消・下書きの削除、設定の変更
const OWNER_POST = /^\/admin\/(broadcast\/(send|control|delete)|settings|links|media|import|rules|scenarios)(\/|$)/;
export const ownerOnly = (method, path, form = {}) => path.startsWith('/admin/settings') || (method === 'POST' && (OWNER_POST.test(path) || /^notify/.test(form.op || '')));
