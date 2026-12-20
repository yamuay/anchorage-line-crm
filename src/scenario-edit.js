// シナリオ編集画面からの保存・複製・停止など
import { InputError, MAX_BUBBLES, cleanBubbles, sendTest } from './broadcast.js';
import { MEDIA_FILES } from './media-files.js';
import { SCENARIOS, isBuiltin, loadScenarios, remapSteps } from './scenarios.js';

export const MAX_STEPS = 60;
const bad = (m) => { throw new InputError(m); };
const LIMITS = { s: 3600, m: 525600, h: 8760, d: 365 };

// 待ち時間：{s:10} / {m:10} / {h:1} / {d:1, at:'18:00'}
export function cleanWait(w, label) {
  const unit = Object.keys(LIMITS).find((u) => w?.[u] != null);
  if (!unit) return { s: 0 };
  const n = Number(w[unit]);
  if (w[unit] === '' || !Number.isInteger(n) || n < 0 || n > LIMITS[unit]) bad(`${label}の待ち時間は、0〜${LIMITS[unit]}の整数にしてください。`);
  if (unit !== 'd') return { [unit]: n };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(w.at || '')) bad(`${label}の送信時刻を入れてください。`);
  return { d: n, at: w.at };
}
const cleanTags = (v, label) => {
  const l = [...new Set((Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean))];
  if (l.length > 10 || l.some((x) => x.length > 100)) bad(`${label}のタグは10個まで、1つ100文字までにしてください。`);
  return l;
};
// メッセージ。ボタン付きの質問と、メニューの有無で変わる文面は、画面で変えられない部分を元の内容（src番目）から引き継ぐ
function cleanMessages(list, old, label, publicUrl) {
  if (!Array.isArray(list)) bad(`${label}の内容が正しくありません。`);
  if (list.length > MAX_BUBBLES) bad(`${label}の吹き出しは${MAX_BUBBLES}つまでです。`);
  return list.map((m, i) => {
    const before = Number.isInteger(m?.src) ? old?.messages?.[m.src] : null;
    const where = (fn) => { try { return fn(); } catch (e) { if (e instanceof InputError) bad(`${label} ${i + 1}つ目：${e.message.replace(/^1つ目の/, '')}`); throw e; } };
    if (m?.type === 'buttons') {
      if (before?.type !== 'buttons') bad(`${label}のボタン付きの質問は、新しく追加できません。`);
      return { type: 'buttons', text: where(() => cleanBubbles([{ type: 'text', text: m.text }]))[0].text, options: before.options };
    }
    const [c] = where(() => cleanBubbles([m]));
    if (c.type === 'text') return before?.type === 'text' && before.menu ? { ...c, menu: before.menu, noMenuText: before.noMenuText } : c;
    const file = c.url.startsWith(`${publicUrl}/media/`) ? c.url.slice(publicUrl.length + 7) : '';
    return MEDIA_FILES.includes(file) && !c.preview ? { type: c.type, file } : c;
  });
}
export function cleanStep(s, old, label, publicUrl) {
  const out = { after: cleanWait(s?.after, `${label}のあと`), messages: cleanMessages(s?.messages, old, label, publicUrl) };
  for (const k of ['tagsAdd', 'tagsRemove']) { const l = cleanTags(s[k], label); if (l.length) out[k] = l; }
  if (s.silent) out.silent = true;
  // メニュー切替などは画面では変えられないので、元の内容を残す
  for (const k of ['menu', 'setStore', 'member', 'startOthers', 'base']) if (old?.[k] != null) out[k] = old[k];
  if (!out.messages.length && !out.tagsAdd && !out.tagsRemove) bad(`${label}に、吹き出しかタグを1つ以上入れてください。`);
  return out;
}

export function cleanScenario(id, input, all, publicUrl) {
  const old = all[id], name = String(input?.name || '').trim();
  if (!name || name.length > 50) bad('シナリオ名を50文字以内で入れてください。');
  if (!Array.isArray(input.steps) || !input.steps.length) bad('メッセージを1通以上入れてください。');
  if (input.steps.length > MAX_STEPS) bad(`1つのシナリオは${MAX_STEPS}通までです。`);
  const origins = input.steps.map((s) => (s?.from == null ? null : s.from)), used = origins.filter((x) => x != null);
  if (used.some((x) => !Number.isInteger(x) || !old?.steps[x]) || new Set(used).size !== used.length) bad('画面を開き直してください。');
  const steps = input.steps.map((s, i) => cleanStep(s, origins[i] == null ? null : old.steps[origins[i]], `${i + 1}通目`, publicUrl));
  const out = { name, start: cleanWait(input.start, '開始'), steps };
  if (input.next) {
    if (!Object.hasOwn(all, input.next)) bad('次のシナリオが正しくありません。');
    // 輪になると、同じ人に送り続けてしまう
    const seen = new Set([id]);
    for (let x = input.next; x; x = all[x]?.next) { if (seen.has(x)) bad('次のシナリオをたどると元に戻ってしまいます。別のシナリオを選んでください。'); seen.add(x); }
    out.next = input.next;
  }
  const stop = [...new Set(Array.isArray(input.stopOnStart) ? input.stopOnStart : [])];
  if (stop.some((x) => x === id || !Object.hasOwn(all, x))) bad('開始時に止めるシナリオが正しくありません。');
  if (stop.length) out.stopOnStart = stop;
  if (old?.issueCoupon) out.issueCoupon = old.issueCoupon;
  return { data: out, origins };
}

// 配信の途中の人の位置をずらす。保存が成功したとき（rev が今回のもの）だけ動く
function moveEnrollments(db, id, origins, oldCount, rev) {
  const map = remapSteps(origins, oldCount);
  if (map.every((to, from) => to === from)) return [];
  return [db.prepare(`UPDATE enrollments SET step=CASE ${map.map((to, from) => `WHEN step=${from} THEN ${to}`).join(' ')} ELSE ${origins.length} END WHERE scenario=? AND status IN ('active','held') AND EXISTS (SELECT 1 FROM scenarios WHERE id=? AND rev=?)`).bind(id, id, rev)];
}
const CONFLICT = 'ほかの画面で先に変更されました。開き直してから、もう一度編集してください。';
const nextId = (all) => { for (let i = 1; ; i++) if (!Object.hasOwn(all, `n${i}`)) return `n${i}`; };

export async function saveScenario(engine, me, { id: given, rev = '', ...input }) {
  const db = engine.db, all = await loadScenarios(db), isNew = given === 'new', id = isNew ? nextId(all) : String(given || '');
  if (!isNew && !Object.hasOwn(all, id)) bad('シナリオが見つかりません。');
  if (!isNew && all[id].rev !== rev) bad(CONFLICT);
  const { data, origins } = cleanScenario(id, input, all, engine.publicUrl);
  const now = engine.now(), mine = crypto.randomUUID(), old = String(rev);
  const [r] = await db.batch([
    db.prepare(`INSERT INTO scenarios (id,data,enabled,rev,updated_at,updated_by) SELECT ?,?,?,?,?,? WHERE ?='' OR EXISTS (SELECT 1 FROM scenarios WHERE id=? AND rev=?)
      ON CONFLICT(id) DO UPDATE SET data=excluded.data, rev=excluded.rev, updated_at=excluded.updated_at, updated_by=excluded.updated_by WHERE scenarios.rev=?`)
      .bind(id, JSON.stringify(data), isNew ? 0 : 1, mine, now, me.name, old, id, old, old),
    ...(isNew ? [] : moveEnrollments(db, id, origins, all[id].steps.length, mine)),
  ]);
  if (!r.meta?.changes) bad(CONFLICT);
  await engine.log(null, 'scenario', `保存 ${id}: ${data.name} (${me.name})`);
  return { id, rev: mine };
}

// 一覧画面の操作：停止・再開、複製、組み込みの内容に戻す、削除
export async function changeScenario(engine, me, { op, id }) {
  const db = engine.db, all = await loadScenarios(db), sc = Object.hasOwn(all, id || '') ? all[id] : bad('シナリオが見つかりません。');
  const now = engine.now(), rev = crypto.randomUUID(), log = (t) => engine.log(null, 'scenario', `${t} ${id}: ${sc.name} (${me.name})`);
  if (op === 'on' || op === 'off') {
    await db.prepare('INSERT INTO scenarios (id,data,enabled,rev,updated_at,updated_by) VALUES (?,NULL,?,?,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, rev=excluded.rev, updated_at=excluded.updated_at, updated_by=excluded.updated_by').bind(id, op === 'on' ? 1 : 0, rev, now, me.name).run();
    await log(op === 'on' ? '有効' : '停止');
    return { msg: op };
  }
  if (op === 'copy') {
    const { enabled, edited, rev: _, ...data } = sc, to = nextId(all);
    data.name = `${sc.name.slice(0, 45)}のコピー`; data.steps = data.steps.map(({ base, ...s }) => s);
    await db.prepare('INSERT INTO scenarios (id,data,enabled,rev,updated_at,updated_by) VALUES (?,?,0,?,?,?)').bind(to, JSON.stringify(data), rev, now, me.name).run();
    await log(`複製 ${to} ←`);
    return { msg: 'copy', id: to };
  }
  if (op === 'revert') {
    if (!isBuiltin(id) || !sc.edited) bad('元に戻す内容がありません。');
    const origins = SCENARIOS[id].steps.map((_, i) => { const at = sc.steps.findIndex((s) => s.base === i); return at < 0 ? null : at; });
    const [r] = await db.batch([db.prepare('UPDATE scenarios SET data=NULL, rev=?, updated_at=?, updated_by=? WHERE id=? AND rev=?').bind(rev, now, me.name, id, sc.rev), ...moveEnrollments(db, id, origins, sc.steps.length, rev)]);
    if (!r.meta?.changes) bad(CONFLICT);
    await log('元に戻す');
    return { msg: 'revert' };
  }
  if (op === 'delete') {
    if (isBuiltin(id)) bad('最初からあるシナリオは削除できません。止めるときは「停止する」を使ってください。');
    const by = Object.entries(all).filter(([k, s]) => k !== id && (s.next === id || s.stopOnStart?.includes(id))).map(([, s]) => s.name);
    if (by.length) bad(`「${by.join('」「')}」から使われているため、削除できません。`);
    const r = await db.prepare(`DELETE FROM scenarios WHERE id=? AND NOT EXISTS (SELECT 1 FROM enrollments WHERE scenario=? AND status IN ('active','held')) AND NOT EXISTS (SELECT 1 FROM links WHERE scenario=?)
      AND NOT EXISTS (SELECT 1 FROM broadcasts WHERE status='scheduled' AND json_extract(track,'$.scenario')=?)`).bind(id, id, id, id).run();
    if (!r.meta?.changes) bad('配信の途中の人がいるか、リンクや予約中の一斉配信で使われているため、削除できません。');
    await log('削除');
    return { msg: 'delete' };
  }
  return bad('操作が正しくありません。');
}

// 1通分を、編集中の内容のまま管理者へ送る
export async function testStep(engine, { id, step }) {
  const all = await loadScenarios(engine.db), from = step?.from;
  const c = cleanStep(step, from == null ? null : all[id]?.steps[from], 'この通', engine.publicUrl);
  if (!c.messages.length) bad('送る吹き出しがありません。');
  return sendTest(engine, c.messages, { ready: true, silent: c.silent });
}
