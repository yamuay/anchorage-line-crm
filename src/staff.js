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
// - パスワードを確かめる前に、1つの SQL で「1回分の枠」を取る（同時に来ても上限を超えない。Codex A2 指摘1）。
//   正しかったら枠を返す。まちがいだったら枠はそのまま失敗として残る
// - 新しい接続元の枠を取るときは、15分の間に失敗している接続元の数（30まで）も同じ SQL で確かめる
//   （同時に来ても上限を超えない。Codex A2 指摘2）。上限に達したら、多くの所からの攻撃とみなし、
//   記録の無い接続元はパスワードを確かめずに断る。解除は cron で期限切れが消えるのを待つか、
//   Cloudflare の D1 の画面で DELETE FROM login_failures を実行する（docs/cutover-guide.md）
// - IPv6 は /64 ごとにまとめ、IPv4 を IPv6 で書いた形（::ffff:a.b.c.d）は IPv4 として扱う
// - D1 が読み書きできないときは、パスワードを確かめずに「しばらく待って」と返す（制限が効かないまま確かめない。
//   管理画面の中身も D1 を使うので、入れても使えない。Codex A5 指摘1、Ryota 2026-12-21 決定カードで「障害中はログインを止める」を選択）
export const LOGIN_LIMIT = { max: 10, windowMs: 15 * 60e3, maxKeys: 30 };

const v4 = (s) => { const p = s.split('.'); return p.length === 4 && p.every((x) => /^\d{1,3}$/.test(x) && +x <= 255) ? p.map(Number) : null; };
function v6(s) {
  if (!/^[0-9a-f:.]+$/.test(s) || (s.match(/::/g) || []).length > 1 || /:::/.test(s)) return null;
  const last = s.lastIndexOf(':');
  if (last < 0) return null;
  if (s.slice(last + 1).includes('.')) { // 末尾の IPv4 を 2 グループに直す
    const q = v4(s.slice(last + 1)); if (!q) return null;
    s = `${s.slice(0, last + 1)}${((q[0] << 8) | q[1]).toString(16)}:${((q[2] << 8) | q[3]).toString(16)}`;
  }
  const parts = s.split('::');
  const a = parts[0] ? parts[0].split(':') : [], b = parts.length > 1 && parts[1] ? parts[1].split(':') : [];
  if (parts.length > 1 ? a.length + b.length > 7 : a.length !== 8) return null;
  const g = parts.length > 1 ? [...a, ...Array(8 - a.length - b.length).fill('0'), ...b] : a;
  return g.every((x) => /^[0-9a-f]{1,4}$/.test(x)) ? g.map((x) => parseInt(x, 16)) : null;
}
// 接続元のキー。IPv4 はそのまま、IPv6 は先頭 4 グループ（/64）。無い・読めないときは 'none'
export function clientKey(req) {
  const ip = String(req.headers.get('cf-connecting-ip') || '').trim().toLowerCase();
  const a = v4(ip); if (a) return a.join('.');
  const n = v6(ip); if (!n) return 'none';
  if (n.slice(0, 5).every((x) => x === 0) && n[5] === 0xffff) return [n[6] >> 8, n[6] & 255, n[7] >> 8, n[7] & 255].join('.');
  return `${n.slice(0, 4).map((x) => x.toString(16)).join(':')}::/64`;
}

// 1回分の枠を取る。1つの SQL の中で、次の両方を確かめてから書く（同時に来ても、断った分は何も書かない。Codex A3 指摘1・2）
// - 期限内で count > 0 の行がある接続元: count < max のときだけ +1
// - それ以外（行が無い・期限切れ・count 0）: 失敗中の接続元が maxKeys 未満のときだけ、新しい回として count 1
// 取れなければ行は返らない。?1 キー ?2 今 ?3 期間 ?4 maxKeys ?5 max
const RESERVE = `INSERT INTO login_failures (ip, count, first_at)
  SELECT ?1, 1, ?2
  WHERE CASE WHEN EXISTS (SELECT 1 FROM login_failures WHERE ip = ?1 AND first_at > ?2 - ?3 AND count > 0)
    THEN EXISTS (SELECT 1 FROM login_failures WHERE ip = ?1 AND count < ?5)
    ELSE (SELECT COUNT(*) FROM login_failures WHERE first_at > ?2 - ?3 AND count > 0) < ?4 END
  ON CONFLICT(ip) DO UPDATE SET
    count    = CASE WHEN first_at <= ?2 - ?3 OR count <= 0 THEN 1 ELSE count + 1 END,
    first_at = CASE WHEN first_at <= ?2 - ?3 OR count <= 0 THEN ?2 ELSE first_at END
  RETURNING count, first_at`;
const RELEASE = 'UPDATE login_failures SET count = count - 1 WHERE ip = ? AND first_at = ? AND count > 0';
const READ = 'SELECT count, first_at FROM login_failures WHERE ip=?';

// 戻り値: { me } ログインできた／{ me: null } 認証が必要／{ locked: 残りミリ秒 } しばらくログインできない／
// { unavailable: true } D1 が使えないので確かめていない（503 にする）
// D1 の書き込みは、パスワードを確かめるたびに表の行を 2 回（枠を取る・返す）。新しい回を始めるときは索引も書き、
// cron の掃除でも消した行の分だけ書く。管理画面の 1 ページで 1 回確かめるので、1 日に数百ページなら
// 千〜数千行ほどの見込み（無料枠は 1 日 10 万行。実際の数は Cloudflare の D1 の画面の rows written で確かめる）
export async function login(req, env, db, now) {
  const hasAuth = (req.headers.get('authorization') || '').startsWith('Basic ');
  if (!hasAuth) return { me: null }; // ブラウザが最初に聞きに来るときは、まだ数えない
  const { max, windowMs, maxKeys } = LOGIN_LIMIT, key = clientKey(req);
  const lockedRow = (r) => (r && r.count > 0 && now - r.first_at < windowMs && r.count >= max ? { locked: r.first_at + windowMs - now } : null);
  let slot;
  try {
    // 止まっている接続元は、書き込まずに断る
    const pre = lockedRow(await db.prepare(READ).bind(key).first());
    if (pre) return pre;
    slot = await db.prepare(RESERVE).bind(key, now, windowMs, maxKeys, max).first();
  } catch (e) {
    console.error('login limit unavailable', e?.message || e);
    return { unavailable: true };
  }
  if (!slot) { // 断った（上限に達した接続元か、多くの所からの攻撃）。読み直しが失敗しても断ったまま（Codex A4 指摘1）
    try { return lockedRow(await db.prepare(READ).bind(key).first()) || { locked: windowMs }; } catch { return { locked: windowMs }; }
  }
  let me = null, ok = false;
  try { me = await authenticate(req, env, db); ok = true; }
  catch (e) { console.error('login check unavailable', e?.message || e); } // スタッフの照合で D1 が失敗したときも 503 にする（A6 指摘1）
  finally {
    // 正しかったとき、または確かめる途中でエラーになったときは枠を返す（まちがいとして数えない。Codex A3 指摘3）。
    // 返す書き込みが失敗しても、やり直さない（ほかの人の枠を消さないため）。残った分は 15 分で消える
    if (me || !ok) {
      try { await db.prepare(RELEASE).bind(key, slot.first_at).run(); } catch (e) { console.error('login limit release failed', e?.message || e); } // A4 指摘2
    }
  }
  return ok ? { me } : { unavailable: true };
}

// 期限の切れた記録と、使い終わった枠（count 0）を消す（cron から呼ぶ）
export async function cleanLoginFailures(db, now) {
  await db.prepare('DELETE FROM login_failures WHERE first_at <= ? OR count <= 0').bind(now - LOGIN_LIMIT.windowMs).run();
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
