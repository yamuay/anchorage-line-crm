// 一斉配信：内容の確認、下書き、送信待ちの処理、画像・動画のアップロード
import { STORES } from './config/content.js';
import { loadScenarios } from './scenarios.js';
import { checkSendAt } from './extras.js';
import { trackBubbles } from './links.js';
import { RUNNING, isStopped } from './stop.js';

export const MAX_BUBBLES = 5, MAX_TEXT = 4500;
export const FIELDS = { '[[name]]': '名前（〇〇さん）', '[[store]]': '店舗名', '[[coupon:trial]]': '無料体験クーポンのURL', '[[coupon:join]]': '入会特典クーポンのURL' };
const IMAGE_MAX = 10 * 1024 * 1024, VIDEO_MAX = 200 * 1024 * 1024;
// 無料プランの通信・データベースの回数制限に収まる人数（1人ずつ送る場合）
const PER_RUN = 30, PER_RUN_COUPON = 10, MAX_CALLS = 35, RETRY_CALLS = 45;

export const TARGETS = {
  all: ['全員', 'blocked=0'],
  members: ['メンバー全員', 'blocked=0 AND member=1'],
  prospects: ['見込み客（メンバー以外）', 'blocked=0 AND member=0'],
  ...Object.fromEntries(Object.entries(STORES).map(([k, s]) => [`store_${k}`, [`${s.name}のメンバー`, `blocked=0 AND member=1 AND store='${k}'`]])),
  ...Object.fromEntries(Object.entries(STORES).map(([k, s]) => [`near_${k}`, [`${s.name}が近い見込み客`, `blocked=0 AND member=0 AND store='${k}'`]])),
};
export async function targetCounts(db) {
  const r = await db.prepare(`SELECT ${Object.entries(TARGETS).map(([k, [, w]]) => `SUM(CASE WHEN ${w} THEN 1 ELSE 0 END) AS "${k}"`).join(', ')} FROM users`).first();
  return Object.fromEntries(Object.keys(TARGETS).map((k) => [k, r?.[k] || 0]));
}

// 条件を指定した送信先。{all:[], any:[], none:[], store, member, from, to} → SQLの条件
const DATE = /^\d{4}-\d\d-\d\d$/;
export function cleanSegment(s) {
  if (!s || typeof s !== 'object') bad('送信先を選んでください。');
  const tags = (v) => { const l = [...new Set((Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean))]; if (l.length > 10 || l.some((x) => x.length > 100)) bad('タグは10個までにしてください。'); return l; };
  const out = { all: tags(s.all), any: tags(s.any), none: tags(s.none) };
  if (s.store) { if (!Object.hasOwn(STORES, s.store)) bad('店舗が正しくありません。'); out.store = s.store; }
  if (s.member === '1' || s.member === '0') out.member = s.member;
  for (const k of ['from', 'to']) if (s[k]) { if (!DATE.test(s[k]) || Number.isNaN(Date.parse(s[k]))) bad('友だち追加日が正しくありません。'); out[k] = s[k]; }
  if (out.from && out.to && out.from > out.to) bad('友だち追加日の範囲が逆になっています。');
  return out;
}
export function resolveTarget(target) {
  if (typeof target === 'string' && Object.hasOwn(TARGETS, target)) return { key: target, label: TARGETS[target][0], where: TARGETS[target][1], binds: [] };
  let s = target;
  if (typeof s === 'string') { try { s = JSON.parse(s); } catch { s = null; } }
  s = cleanSegment(s);
  const w = ['blocked=0'], binds = [], label = [];
  const tagged = (list) => { binds.push(JSON.stringify(list)); return 'user_id IN (SELECT user_id FROM user_tags WHERE tag IN (SELECT value FROM json_each(?)))'; };
  for (const t of s.all) { w.push(tagged([t])); label.push(`「${t}」あり`); }
  if (s.any.length) { w.push(tagged(s.any)); label.push(`${s.any.map((t) => `「${t}」`).join('か')}あり`); }
  if (s.none.length) { w.push(`NOT ${tagged(s.none)}`); label.push(`${s.none.map((t) => `「${t}」`).join('と')}を除く`); }
  if (s.store) { w.push('store=?'); binds.push(s.store); label.push(STORES[s.store].name); }
  if (s.member) { w.push('member=?'); binds.push(Number(s.member)); label.push(s.member === '1' ? 'メンバー' : '見込み客'); }
  if (s.from) { w.push('followed_at>=?'); binds.push(Date.parse(`${s.from}T00:00:00+09:00`)); label.push(`${s.from}以降に追加`); }
  if (s.to) { w.push('followed_at<?'); binds.push(Date.parse(`${s.to}T00:00:00+09:00`) + 24 * 3600e3); label.push(`${s.to}までに追加`); }
  return { key: JSON.stringify(s), label: `条件指定：${label.join('、') || 'ブロック以外の全員'}`, where: w.join(' AND '), binds };
}
export const targetLabel = (t) => { try { return resolveTarget(t).label; } catch { return ''; } };
export async function countTarget(db, target) {
  const t = resolveTarget(target);
  return (await db.prepare(`SELECT COUNT(*) AS n FROM users WHERE ${t.where}`).bind(...t.binds).first()).n;
}
async function cleanTrack(db, t) {
  if (!t || !['count', 'person'].includes(t.mode)) return null;
  const tag = String(t.tag || '').trim().slice(0, 100), scenario = String(t.scenario || '');
  if (scenario && !Object.hasOwn(await loadScenarios(db), scenario)) bad('シナリオが正しくありません。');
  if (t.mode === 'count' && (tag || scenario)) bad('タグやシナリオを使うときは「誰がクリックしたかも記録」を選んでください。');
  return JSON.stringify({ mode: t.mode, tag: tag || null, scenario: scenario || null });
}

export class InputError extends Error {}
const bad = (m) => { throw new InputError(m); };
const httpsUrl = (s, label) => {
  let u; try { u = new URL(String(s || '').trim()); } catch { bad(`${label}を選ぶか、https:// で始まるURLを入れてください。`); }
  if (u.protocol !== 'https:' || u.href.length > 2000) bad(`${label}は https:// で始まるURLにしてください。`);
  return u.href;
};
// 画面・下書きから来た吹き出しを確かめて整える。strict=false は下書きの保存用（書きかけを許す）
export function cleanBubbles(list, { strict = true } = {}) {
  if (!Array.isArray(list) || !list.length) bad('吹き出しを1つ以上入れてください。');
  if (list.length > MAX_BUBBLES) bad(`吹き出しは${MAX_BUBBLES}つまでです。`);
  return list.map((b, i) => {
    const n = `${i + 1}つ目の`;
    if (b?.type === 'text') {
      const text = String(b.text ?? '').replaceAll('\r\n', '\n');
      if (text.length > MAX_TEXT) bad(`${n}本文が長すぎます（${MAX_TEXT}文字まで）。`);
      if (strict) {
        if (!text.trim()) bad(`${n}本文が空です。`);
        const unknown = (text.match(/\[\[[^\]]*\]\]/g) || []).filter((f) => !Object.hasOwn(FIELDS, f));
        if (unknown.length) bad(`${n}本文に、使えない差し込みがあります：${[...new Set(unknown)].join(' ')}`);
      }
      return { type: 'text', text };
    }
    if (b?.type === 'image' || b?.type === 'video') {
      const label = `${n}${b.type === 'image' ? '画像' : '動画'}`;
      if (!strict && !b.url) return { type: b.type, url: '' };
      const out = { type: b.type, url: httpsUrl(b.url, label) };
      if (b.preview) out.preview = httpsUrl(b.preview, `${label}のプレビュー`);
      return out;
    }
    return bad(`${n}吹き出しの種類が正しくありません。`);
  });
}

// ---------- 下書き ----------
export async function saveDraft(db, { id, title, bubbles }, now) {
  const list = JSON.stringify(cleanBubbles(bubbles, { strict: false }));
  const name = String(title || '').trim().slice(0, 100) || '（無題）';
  if (id) {
    const r = await db.prepare("UPDATE broadcasts SET title=?, bubbles=?, updated_at=? WHERE id=? AND status='draft'").bind(name, list, now, id).run();
    if (r.meta?.changes) return Number(id);
  }
  return (await db.prepare("INSERT INTO broadcasts (status,title,bubbles,created_at,updated_at) VALUES ('draft',?,?,?,?) RETURNING id").bind(name, list, now, now).first()).id;
}

// ---------- 管理者あてのテスト送信 ----------
// ready=true は、確認済みの内容（シナリオのボタン付き質問など）をそのまま送る
export async function sendTest(engine, bubbles, { ready = false, silent = false } = {}) {
  const list = ready ? bubbles : cleanBubbles(bubbles);
  const staff = (await engine.db.prepare('SELECT * FROM users WHERE notify=1 AND blocked=0 LIMIT 10').all()).results;
  if (!staff.length) bad('テストの送り先がいません。友だちの画面で、自分の「新着通知を受け取る」をオンにしてください。');
  const ok = [], ng = [];
  for (const u of staff) {
    try { await engine.line.push(u.user_id, await engine.render(u, list), undefined, { silent }); ok.push(u.display_name || '(名前なし)'); }
    catch (e) { ng.push(`${u.display_name || '(名前なし)'}：${e.message}`); }
  }
  await engine.log(null, 'broadcast_test', `成功${ok.length} 失敗${ng.length}${ng.length ? ` ${ng[0].slice(0, 300)}` : ''}`);
  return { ok, ng };
}

// ---------- 配信 ----------
const uses = (list, re) => list.some((b) => b.type === 'text' && re.test(b.text));

export async function createBroadcast(db, { target, bubbles, title, nonce, count, confirm, at, track }, now, publicUrl = '') {
  const t = resolveTarget(target), sendAt = at ? checkSendAt(at, now) : null, tracking = await cleanTrack(db, track);
  if (confirm !== true) bad('確認のチェックを入れてください。');
  if (!/^[\w-]{16,64}$/.test(nonce || '')) bad('画面を開き直してください。');
  if (await isStopped(db)) bad('いま配信をすべて止めています。「設定」の「配信の停止」で再開してから送ってください。');
  const list = cleanBubbles(bubbles);
  const before = await db.prepare('SELECT id FROM broadcasts WHERE nonce=?').bind(nonce).first();
  if (before) return before.id; // 二度押し
  const n = await countTarget(db, t.key);
  if (!n) bad('送信先に当てはまる人がいません。');
  if (n !== count) bad(`送信先の人数が変わりました（${count}人 → ${n}人）。画面を開き直して確認してください。`);
  const row = await db.prepare("INSERT OR IGNORE INTO broadcasts (status,title,bubbles,target,total,nonce,send_at,track,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id")
    .bind(sendAt ? 'scheduled' : 'preparing', String(title || '').trim().slice(0, 100) || '（無題）', JSON.stringify(list), t.key, n, nonce, sendAt, tracking, now, now).first();
  if (!row) return (await db.prepare('SELECT id FROM broadcasts WHERE nonce=?').bind(nonce).first()).id;
  if (!sendAt) await startBroadcast(db, row.id, now, publicUrl);
  return row.id;
}

// 送信先を確定して送信を始める。1つのまとまりとして書くので、途中で止まっても中途半端な状態にならない
async function startBroadcast(db, id, now, publicUrl) {
  const b = await db.prepare("SELECT * FROM broadcasts WHERE id=? AND status IN ('preparing','scheduled')").bind(id).first();
  if (!b) return;
  const t = resolveTarget(b.target), track = b.track ? JSON.parse(b.track) : null, still = `EXISTS (SELECT 1 FROM broadcasts WHERE id=? AND status=?) AND ${RUNNING}`;
  const { list, links } = track ? trackBubbles(JSON.parse(b.bubbles), track, publicUrl) : { list: JSON.parse(b.bubbles), links: [] };
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO broadcast_recipients (broadcast_id,user_id) SELECT ?, user_id FROM users WHERE ${t.where} AND ${still}`).bind(id, ...t.binds, id, b.status),
    ...links.map((l) => db.prepare(`INSERT INTO links (code,url,broadcast_id,tag,scenario,created_at) SELECT ?,?,?,?,?,? WHERE ${still}`).bind(l.code, l.url, id, track.tag, track.scenario, now, id, b.status)),
    db.prepare(`UPDATE broadcasts SET status='sending', bubbles=?, updated_at=?, total=(SELECT COUNT(*) FROM broadcast_recipients WHERE broadcast_id=?) WHERE id=? AND status=? AND ${RUNNING}`).bind(JSON.stringify(list), now, id, id, b.status),
  ]);
}
// 定期実行：予約の時刻が来た一斉配信を始める
export async function startDue(engine) {
  const b = await engine.db.prepare(`SELECT id FROM broadcasts WHERE status='scheduled' AND send_at<=? AND ${RUNNING} ORDER BY send_at LIMIT 1`).bind(engine.now()).first();
  if (b) await startBroadcast(engine.db, b.id, engine.now(), engine.publicUrl);
}

export async function progress(db, id) {
  const b = await db.prepare('SELECT id,status,title,target,total,error,created_at,send_at,track,bubbles FROM broadcasts WHERE id=?').bind(id).first();
  if (!b) return null;
  const c = [0, 0, 0, 0, 0];
  for (const r of (await db.prepare('SELECT status, COUNT(*) AS n FROM broadcast_recipients WHERE broadcast_id=? GROUP BY status').bind(id).all()).results) c[r.status] = r.n;
  return { ...b, waiting: c[0], unsure: c[1], sent: c[2], failed: c[3], skipped: c[4] };
}

// 1回分だけ送る。画面からの繰り返しと定期実行が同時に動いても、同じ人を二度取らない
export async function runBroadcast(engine, id) {
  const { db, line } = engine;
  const b = await db.prepare(`SELECT * FROM broadcasts WHERE id=? AND status='sending' AND ${RUNNING}`).bind(id).first();
  if (!b) return false;
  const list = JSON.parse(b.bubbles);
  const coupon = uses(list, /\[\[coupon:/), each = coupon || uses(list, /\[\[(name\]\]|link:)/), byStore = uses(list, /\[\[store\]\]/);
  const left = MAX_CALLS - (line.calls || 0);
  if (left < 6 || (db.count || 0) > (coupon ? 8 : 36)) return false; // 残りは次の回で送る
  const limit = each ? Math.min(left, coupon ? PER_RUN_COUPON : PER_RUN) : 500;
  const mark = (ids, status) => db.prepare('UPDATE broadcast_recipients SET status=? WHERE broadcast_id=? AND user_id IN (SELECT value FROM json_each(?))').bind(status, id, JSON.stringify(ids)).run();
  await db.prepare('UPDATE broadcast_recipients SET status=4 WHERE broadcast_id=? AND status=0 AND user_id IN (SELECT user_id FROM users WHERE blocked=1)').bind(id).run();
  // 先に「送信中」にしてから送る（途中で止まっても二重に送らない）。一時停止・取消・全体の停止は、この SQL の中でもう一度確かめる
  const ids = (await db.prepare(`UPDATE broadcast_recipients SET status=1 WHERE broadcast_id=? AND status=0 AND user_id IN (SELECT user_id FROM broadcast_recipients WHERE broadcast_id=? AND status=0 LIMIT ?)
    AND EXISTS (SELECT 1 FROM broadcasts WHERE id=? AND status='sending') AND ${RUNNING} RETURNING user_id`)
    .bind(id, id, limit, id).all()).results.map((r) => r.user_id);
  if (!ids.length) {
    await db.prepare("UPDATE broadcasts SET status='done', updated_at=? WHERE id=? AND status='sending' AND NOT EXISTS (SELECT 1 FROM broadcast_recipients WHERE broadcast_id=? AND status=0)").bind(engine.now(), id, id).run();
    return false;
  }
  const users = (await db.prepare('SELECT rowid AS rid, user_id, display_name, store FROM users WHERE user_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all()).results;
  const groups = new Map();
  for (const u of users) {
    const k = each ? u.user_id : byStore ? u.store || '' : '';
    if (!groups.has(k)) groups.set(k, { user: u, ids: [] });
    groups.get(k).ids.push(u.user_id);
  }
  const ok = [], ng = [], back = [], saved = [];
  let stop = null, lastError = null;
  const queue = [...groups.values()];
  const work = async () => {
    for (let g; (g = queue.shift());) {
      if (stop) { back.push(...g.ids); continue; }
      let msgs;
      const key = crypto.randomUUID();
      const send = () => (g.ids.length === 1 ? line.push(g.ids[0], msgs, key) : line.multicast(g.ids, msgs, key));
      try {
        msgs = await engine.render(g.user, list);
        try { await send(); } catch (e) {
          // 応答が得られなかったときは、同じ再試行キーでもう一度だけ送る（LINE側で二重送信にならない）
          if ((e.status && e.status < 500) || (line.calls || 0) >= RETRY_CALLS) throw e;
          await send();
        }
        ok.push(...g.ids); saved.push([g.ids, msgs]);
      } catch (e) {
        if (e.status === 409) { ok.push(...g.ids); saved.push([g.ids, msgs]); }
        else if (e.status === 429 || e.status === 401 || e.status === 403) { stop = e.message; back.push(...g.ids); }
        else { lastError = e.message; ng.push(...g.ids); }
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, work));
  if (ok.length) await mark(ok, 2);
  if (ng.length) await mark(ng, 3);
  if (back.length) await mark(back, 0);
  // 同時に動いた別の回が、先に「完了」にしていることがある。待ちに戻した人が残るので「一時停止」にする（STEP-016 A2 指摘4）
  if (stop || lastError) {
    await db.prepare(`UPDATE broadcasts SET ${stop ? "status=CASE WHEN status='sending' OR (status='done' AND EXISTS (SELECT 1 FROM broadcast_recipients WHERE broadcast_id=broadcasts.id AND status=0)) THEN 'paused' ELSE status END, " : ''}error=?, updated_at=? WHERE id=?`).bind((stop || lastError).slice(0, 500), engine.now(), id).run();
  }
  await engine.recordGroups(saved, 'broadcast');
  return !stop;
}

// 定期実行：画面を閉じた後の続きを送る。配信があれば true
export async function runPending(engine) {
  const b = await engine.db.prepare(`SELECT id FROM broadcasts WHERE status='sending' AND ${RUNNING} ORDER BY id LIMIT 1`).first();
  if (!b) return false;
  for (let i = 0; i < 3 && (await runBroadcast(engine, b.id)); i++);
  return true;
}

export async function control(db, id, op, now) {
  // 予約の取消は、内容をそのまま下書きに戻す
  if (op === 'unschedule') { await db.prepare("UPDATE broadcasts SET status='draft', send_at=NULL, nonce=NULL, track=NULL, total=0, updated_at=? WHERE id=? AND status='scheduled'").bind(now, id).run(); return; }
  const [to, from] = { pause: ['paused', "'sending'"], resume: ['sending', "'paused'"], cancel: ['cancelled', "'paused','sending'"] }[op] || bad('操作が正しくありません。');
  await db.prepare(`UPDATE broadcasts SET status=?, error=CASE ? WHEN 'resume' THEN NULL ELSE error END, updated_at=? WHERE id=? AND status IN (${from})`).bind(to, op, now, id).run();
}

// ---------- 画像・動画のアップロード（R2） ----------
const KEY = /^bc-[0-9a-f]{32}\.(jpg|png|mp4)$/;
const TYPE = { jpg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4' };
function sniff(buf) {
  const b = new Uint8Array(buf.slice(0, 12)), s = String.fromCharCode(...b);
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (s.startsWith('\x89PNG')) return 'png';
  if (s.slice(4, 8) === 'ftyp' && !s.slice(8, 12).startsWith('qt')) return 'mp4';
  return null;
}
export async function upload(req, env, url) {
  if (!env.MEDIA) bad('画像の保存先（R2）が設定されていません。');
  const q = url.searchParams, step = q.get('step');
  const name = (ext) => `bc-${crypto.randomUUID().replaceAll('-', '')}.${ext}`;
  const result = (key) => ({ url: `${env.PUBLIC_URL.replace(/\/$/, '')}/media/${key}` });
  if (step === 'image') {
    if (Number(req.headers.get('content-length')) > IMAGE_MAX) bad('画像は10MBまでです。');
    const buf = await req.arrayBuffer(), ext = sniff(buf);
    if (buf.byteLength > IMAGE_MAX) bad('画像は10MBまでです。');
    if (ext !== 'jpg' && ext !== 'png') bad('画像はJPEGかPNGを選んでください。');
    const key = name(ext);
    await env.MEDIA.put(key, buf, { httpMetadata: { contentType: TYPE[ext] } });
    return result(key);
  }
  if (step === 'start') {
    if (!(Number(q.get('size')) > 0 && Number(q.get('size')) <= VIDEO_MAX)) bad('動画は200MBまでです。');
    const key = name('mp4');
    return { key, id: (await env.MEDIA.createMultipartUpload(key, { httpMetadata: { contentType: TYPE.mp4 } })).uploadId };
  }
  const key = q.get('key') || '';
  if (!KEY.test(key)) bad('アップロードの指定が正しくありません。');
  const up = env.MEDIA.resumeMultipartUpload(key, q.get('id') || '');
  if (step === 'part') {
    const n = Number(q.get('n')), buf = await req.arrayBuffer();
    if (!(n >= 1 && n <= 40)) bad('動画は200MBまでです。');
    if (n === 1 && sniff(buf) !== 'mp4') { await up.abort(); bad('動画はMP4を選んでください（iPhoneのMOVは使えません）。'); }
    const p = await up.uploadPart(n, buf);
    return { partNumber: p.partNumber, etag: p.etag };
  }
  if (step === 'done') {
    const obj = await up.complete((await req.json()).parts);
    if (obj.size > VIDEO_MAX) { await env.MEDIA.delete(key); bad('動画は200MBまでです。'); }
    return result(key);
  }
  return bad('アップロードの指定が正しくありません。');
}
