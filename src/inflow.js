// 流入リンク：/f/コード → LINEログイン（友だち追加画面つき）→ 誰が来たか分かるので、タグ・シナリオを付ける
// LINEは友だち追加の経路をWebhookで教えないため、プロラインと同じくLINEログインで本人を確かめる
import { InputError } from './broadcast.js';
import { esc } from './html.js';
import { newCode } from './links.js';
import { runRules } from './rules.js';

const AUTH = 'https://access.line.me/oauth2/v2.1/authorize';
const TOKEN = 'https://api.line.me/oauth2/v2.1/token';
const VERIFY = 'https://api.line.me/oauth2/v2.1/verify';

export const loginReady = (env) => !!(env.LINE_LOGIN_CHANNEL_ID && env.LINE_LOGIN_CHANNEL_SECRET);
const addUrl = (env) => `https://line.me/R/ti/p/${encodeURIComponent(env.LINE_OA_ID || '')}`;
export const destination = (env, link) => link.url || addUrl(env);
const callback = (env, url) => `${(env.PUBLIC_URL || url.origin).replace(/\/$/, '')}/f/callback`;
const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', ...headers } });
// state の印：LINEアプリ内でログインすると、戻り先が別のブラウザ（Cookie なし）になることがある。
// そのため Cookie に頼らず、リンクのコード・乱数・期限をチャネルシークレットで署名して照合する（10分有効）
const STATE_TTL = 10 * 60e3;
async function sign(env, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.LINE_LOGIN_CHANNEL_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`inflow:${text}`)))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function makeState(env, code, now) {
  const nonce = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const body = `${code}.${nonce}.${(now + STATE_TTL).toString(36)}`;
  return `${body}.${await sign(env, body)}`;
}
// 正しければ ''、だめなら理由
export async function checkState(env, state, now) {
  const [code, nonce, exp, sig] = String(state || '').split('.');
  if (!code || !nonce || !exp || !sig) return '印の形が違う';
  if (sig !== (await sign(env, `${code}.${nonce}.${exp}`))) return '印が合わない';
  if (Number.parseInt(exp, 36) < now) return '印の期限切れ（10分以上たってから戻った）';
  return '';
}

// /f/コード：LINEログインへ。ログインの設定がまだなら、数えるだけで行き先へ
export async function openInflow(req, env, engine, code) {
  const link = await engine.db.prepare("SELECT * FROM links WHERE code=? AND kind='inflow'").bind(code).first();
  if (!link) return new Response('リンクが見つかりません', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  await engine.db.prepare('UPDATE links SET clicks=clicks+1, last_at=? WHERE id=?').bind(engine.now(), link.id).run();
  if (!loginReady(env)) return redirect(destination(env, link));
  const q = new URLSearchParams({ response_type: 'code', client_id: env.LINE_LOGIN_CHANNEL_ID, redirect_uri: callback(env, new URL(req.url)), state: await makeState(env, code, engine.now()), scope: 'openid profile', bot_prompt: 'aggressive' });
  return redirect(`${AUTH}?${q}`);
}

// LINEログインから戻ってきたところ
export async function inflowCallback(req, env, engine, fetcher = fetch) {
  const url = new URL(req.url);
  const state = url.searchParams.get('state') || '';
  const [code] = state.split('.');
  const link = /^\w{8}$/.test(code || '') ? await engine.db.prepare("SELECT * FROM links WHERE code=? AND kind='inflow'").bind(code).first() : null;
  const done = (to) => redirect(to);
  if (!link) return new Response('リンクが見つかりません', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  // ログインを断った・別の画面から来た（なりすまし防止の印が合わない）ときは、理由だけ残して行き先へ
  const reason = !loginReady(env) ? 'ログインの設定がない' : !url.searchParams.get('code') ? `ログインが完了しなかった（${(url.searchParams.get('error') || '理由なし').replace(/[^\w ]/g, '').slice(0, 40)}）`
    : await checkState(env, state, engine.now());
  if (reason) { await engine.log(null, 'inflow_skip', `${code}: ${reason}`); return done(destination(env, link)); }
  try {
    const tok = await fetcher(TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: callback(env, url), client_id: env.LINE_LOGIN_CHANNEL_ID, client_secret: env.LINE_LOGIN_CHANNEL_SECRET }) });
    if (!tok.ok) throw new Error(`token ${tok.status}`);
    const { id_token: idToken } = await tok.json();
    const v = await fetcher(VERIFY, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ id_token: idToken, client_id: env.LINE_LOGIN_CHANNEL_ID }) });
    if (!v.ok) throw new Error(`verify ${v.status}`);
    const { sub } = await v.json();
    if (!/^U[0-9a-f]{32}$/.test(sub || '')) throw new Error('userId');
    await recordInflow(engine, sub, link, url.searchParams.get('friendship_status_changed') === 'true');
  } catch (e) { console.error('inflow', e); await engine.log(null, 'error', `流入リンク ${code}: ${e.message}`); }
  return done(destination(env, link));
}

// 最初に通った流入リンクだけ残す。友だちとして登録済みなら、その場でタグを付ける
export async function recordInflow(engine, userId, link, added) {
  const r = await engine.db.prepare('INSERT OR IGNORE INTO inflows (user_id, link_id, added, at) VALUES (?,?,?,?)').bind(userId, link.id, added ? 1 : 0, engine.now()).run();
  if (!r.meta?.changes) return;
  if (await engine.getUser(userId)) await applyInflow(engine, userId);
}

// 友だち追加のあと（Webhookの follow）にも呼ぶ。どちらが先に来ても1回だけ付ける
export async function applyInflow(engine, userId) {
  const row = await engine.db.prepare('SELECT i.*, l.tag, l.scenario, l.code FROM inflows i JOIN links l ON l.id=i.link_id WHERE i.user_id=? AND i.applied_at IS NULL').bind(userId).first();
  if (!row) return;
  const r = await engine.db.prepare('UPDATE inflows SET applied_at=? WHERE user_id=? AND applied_at IS NULL').bind(engine.now(), userId).run();
  if (!r.meta?.changes) return;
  await engine.log(userId, 'inflow', row.code);
  await engine.applyActions(userId, { tagsAdd: row.tag ? [row.tag] : [], start: row.scenario ? [row.scenario] : [] });
  await runRules(engine, userId, 'link', row.code);
}

export async function addInflow(db, { label, tag, scenario, dest }, scenarios, now) {
  const name = String(label || '').trim().slice(0, 100), t = String(tag || '').trim().slice(0, 100), s = String(scenario || '');
  if (!name) throw new InputError('名前を入れてください（例：Instagram広告 大橋）。');
  if (!t && !s) throw new InputError('付けるタグか、始めるシナリオを選んでください。');
  if (s && !Object.hasOwn(scenarios, s)) throw new InputError('シナリオが正しくありません。');
  let to = String(dest || '').trim();
  if (to) { try { const u = new URL(to); if (u.protocol !== 'https:') throw 0; to = u.href; } catch { throw new InputError('行き先は https:// で始まるURLにしてください（空なら友だち追加の画面）。'); } }
  await db.prepare("INSERT INTO links (code,url,label,tag,scenario,kind,created_at) VALUES (?,?,?,?,?,'inflow',?)").bind(newCode(), to, name, t || null, s || null, now).run();
}

export async function inflowSection(db, env, me, scenarios) {
  const rows = (await db.prepare("SELECT l.*, (SELECT COUNT(*) FROM inflows i WHERE i.link_id=l.id) AS people, (SELECT COUNT(*) FROM inflows i WHERE i.link_id=l.id AND i.added=1) AS added FROM links l WHERE l.kind='inflow' ORDER BY l.id").all()).results;
  const base = (env.PUBLIC_URL || '').replace(/\/$/, '');
  const opts = Object.entries(scenarios).map(([k, s]) => `<option value="${esc(k)}">${esc(`${k}: ${s.name}`)}</option>`).join('');
  return `<h2 id="inflow">流入リンク（友だち追加の経路）</h2>
    <p class="small">広告やチラシに載せるURLです。開いた人はLINEログインで本人を確かめてから友だち追加の画面に進むので、誰がどのリンクから来たか分かり、タグやシナリオを自動で付けます。最初に通ったリンクだけを記録します。</p>
    ${loginReady(env) ? '' : '<p class="flash">LINEログインのチャネルがまだ設定されていません。今は開いた回数を数えて友だち追加の画面へ進むだけで、タグは付きません。</p>'}
    <table><tr><th>名前</th><th>URL</th><th>開いた</th><th>本人確認</th><th>うち新規追加</th><th>付けるもの</th></tr>${rows.map((l) => `<tr><td>${esc(l.label)}</td><td class="small">${esc(`${base}/f/${l.code}`)}</td><td>${l.clicks}</td><td>${l.people}</td><td>${l.added}</td><td class="small">${[l.tag ? `タグ：${esc(l.tag)}` : '', l.scenario ? `シナリオ：${esc(scenarios[l.scenario]?.name || l.scenario)}` : ''].filter(Boolean).join('<br>')}</td></tr>`).join('') || '<tr><td colspan="6">まだありません。</td></tr>'}</table>
    ${me.role === 'owner' ? `<div class="card"><b>流入リンクを作る</b><form method="post" action="/admin/links#inflow"><input type="hidden" name="op" value="inflow">
      <p><input name="label" maxlength="100" placeholder="名前（例：Instagram広告 大橋）" size="30"></p>
      <p>付けるタグ <input name="tag" maxlength="100" placeholder="例：流入_Instagram大橋"></p>
      <p>始めるシナリオ <select name="scenario"><option value="">なし</option>${opts}</select></p>
      <p>行き先（任意） <input name="dest" type="url" placeholder="空なら友だち追加の画面" size="30"></p><button>作る</button></form></div>` : ''}`;
}
