// IF-THEN 自動化ルール：「ボタンを押した／タグが付いた／リンクを踏んだ」ら「タグを付け外し・シナリオ開始・メッセージ送信」
import { isStopped } from './stop.js';
import { InputError } from './broadcast.js';
import { esc } from './html.js';

export const TRIGGERS = { postback: 'ボタンを押した', tag: 'タグが付いた', link: 'リンクを踏んだ' };
// ルールがルールを呼ぶ（タグ→タグ）ときの深さの上限。輪になっても止まる
const MAX_DEPTH = 3;

const list = (v) => String(v || '').split(/[,、\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 10);

export function cleanRule(form, scenarios) {
  const name = String(form.name || '').trim().slice(0, 100);
  const trigger = String(form.trigger || '');
  const match = String(form.match || '').trim().slice(0, 100);
  if (!name) throw new InputError('ルールの名前を入れてください。');
  if (!Object.hasOwn(TRIGGERS, trigger)) throw new InputError('きっかけを選んでください。');
  if (!match) throw new InputError(trigger === 'postback' ? 'ボタンのキーを入れてください。' : trigger === 'tag' ? 'タグ名を入れてください。' : 'リンクを選んでください。');
  const actions = { tagsAdd: list(form.tags_add), tagsRemove: list(form.tags_remove), start: list(form.start), text: String(form.text || '').trim().slice(0, 2000) };
  for (const s of actions.start) if (!Object.hasOwn(scenarios, s)) throw new InputError(`シナリオ ${s} がありません。`);
  if (trigger === 'tag' && actions.tagsAdd.includes(match)) throw new InputError('きっかけと同じタグは付けられません。');
  if (!actions.tagsAdd.length && !actions.tagsRemove.length && !actions.start.length && !actions.text) throw new InputError('することを1つ以上入れてください。');
  return { name, trigger, match, actions };
}

export async function addRule(db, form, scenarios, now) {
  const r = cleanRule(form, scenarios);
  await db.prepare('INSERT INTO rules (name,trigger,match,actions,created_at,updated_at) VALUES (?,?,?,?,?,?)').bind(r.name, r.trigger, r.match, JSON.stringify(r.actions), now, now).run();
}

// engine から呼ぶ。当てはまる有効なルールを順に実行する
export async function runRules(engine, userId, trigger, value, depth = 0) {
  if (depth >= MAX_DEPTH || !value) return;
  const rows = (await engine.db.prepare('SELECT * FROM rules WHERE enabled=1 AND trigger=? AND match=? ORDER BY id').bind(trigger, value).all()).results;
  for (const r of rows) {
    let a; try { a = JSON.parse(r.actions); } catch { continue; }
    try {
      await engine.db.prepare('UPDATE rules SET fired=fired+1 WHERE id=?').bind(r.id).run();
      await engine.log(userId, 'rule', `#${r.id} ${r.name}`);
      if (a.text) {
        const u = await engine.getUser(userId);
        if (u && !u.blocked && !(await isStopped(engine.db))) await engine.sendPush(userId, await engine.render(u, [{ type: 'text', text: a.text }]), 'scenario');
      }
      await engine.applyActions(userId, { tagsAdd: a.tagsAdd, tagsRemove: a.tagsRemove, start: a.start }, depth + 1);
    } catch (e) { await engine.log(userId, 'error', `ルール#${r.id}: ${e.message}`); }
  }
}

const fmtActions = (a) => [
  a.tagsAdd?.length ? `タグを付ける：${a.tagsAdd.join('、')}` : '',
  a.tagsRemove?.length ? `タグを外す：${a.tagsRemove.join('、')}` : '',
  a.start?.length ? `シナリオ開始：${a.start.join('、')}` : '',
  a.text ? `メッセージ：${a.text.slice(0, 40)}${a.text.length > 40 ? '…' : ''}` : '',
].filter(Boolean).join(' ／ ');

export async function rulesPage(db, me, { replies, scenarios, flash = '' }) {
  const rules = (await db.prepare('SELECT * FROM rules ORDER BY id').all()).results;
  const links = (await db.prepare('SELECT code, label, url FROM links ORDER BY id DESC LIMIT 100').all()).results;
  const tags = (await db.prepare('SELECT DISTINCT tag FROM user_tags ORDER BY tag LIMIT 300').all()).results.map((r) => r.tag);
  const linkLabel = (l) => l.label || `配信内のリンク（${l.url.slice(0, 40)}）`;
  const linkName = Object.fromEntries(links.map((l) => [l.code, linkLabel(l)]));
  const owner = me.role === 'owner';
  const opts = (pairs) => pairs.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  return `${flash ? `<p class="flash">${esc(flash)}</p>` : ''}<h2>IF-THENルール</h2>
    <p class="small">「◯◯したら、△△する」を決めておくと自動で動きます。ボタンの回答やリンクのクリックは、もともとの自動応答のあとに動きます。メッセージを送ると、月間メッセージ通数を1通使います。</p>
    <table><tr><th>名前</th><th>もし</th><th>したら</th><th>回数</th><th></th></tr>
    ${rules.map((r) => { let a = {}; try { a = JSON.parse(r.actions); } catch {}
      return `<tr${r.enabled ? '' : ' style="color:#999"'}><td>${esc(r.name)}${r.enabled ? '' : '（停止中）'}</td><td>${esc(TRIGGERS[r.trigger])}：${esc(r.trigger === 'link' ? linkName[r.match] || r.match : r.match)}</td><td>${esc(fmtActions(a))}</td><td>${r.fired}</td>
      <td>${owner ? `<form method="post" style="display:inline"><input type="hidden" name="op" value="toggle"><input type="hidden" name="id" value="${r.id}"><button class="sub">${r.enabled ? '止める' : '動かす'}</button></form> <form method="post" style="display:inline" onsubmit="return confirm('削除しますか？')"><input type="hidden" name="op" value="delete"><input type="hidden" name="id" value="${r.id}"><button class="sub">削除</button></form>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="5">まだありません。</td></tr>'}</table>
    ${owner ? `<div class="card"><b>ルールを追加</b><form method="post"><input type="hidden" name="op" value="add">
      <p>名前 <input name="name" maxlength="100" placeholder="例：体験希望ボタン→タグ" size="30"></p>
      <p>もし <select name="trigger" onchange="for(const d of this.form.querySelectorAll('[data-t]'))d.hidden=d.dataset.t!==this.value">${opts(Object.entries(TRIGGERS))}</select></p>
      <p data-t="postback">ボタン <select name="match_postback">${opts(replies.map((k) => [k, k]))}</select> <span class="small">（ボタンのキー r=…）</span></p>
      <p data-t="tag" hidden>タグ <input name="match_tag" list="rule-tags" maxlength="100"></p>
      <p data-t="link" hidden>リンク <select name="match_link">${opts(links.map((l) => [l.code, linkLabel(l)]))}</select> <span class="small">（一斉配信で「1人ずつ計測」にしたリンクだけ、誰が踏んだか分かるので動きます）</span></p>
      <p>したら：タグを付ける <input name="tags_add" list="rule-tags" placeholder="複数は、で区切る"></p>
      <p>タグを外す <input name="tags_remove" list="rule-tags"></p>
      <p>シナリオを始める <select name="start"><option value="">なし</option>${opts(Object.entries(scenarios).map(([k, s]) => [k, `${k}: ${s.name}`]))}</select></p>
      <p>メッセージを送る（任意。[[name]] で名前）<textarea name="text" maxlength="2000" style="min-height:60px"></textarea></p>
      <button>追加</button><datalist id="rule-tags">${opts(tags.map((t) => [t, t]))}</datalist></form></div>` : ''}`;
}

export async function changeRules(db, form, scenarios, now) {
  const id = Number(form.id) || 0;
  try {
    if (form.op === 'add') { await addRule(db, { ...form, match: form[`match_${form.trigger}`] }, scenarios, now); return 'ルールを追加しました。'; }
    if (form.op === 'toggle') { await db.prepare('UPDATE rules SET enabled=1-enabled, updated_at=? WHERE id=?').bind(now, id).run(); return '切り替えました。'; }
    if (form.op === 'delete') { await db.prepare('DELETE FROM rules WHERE id=?').bind(id).run(); return '削除しました。'; }
  } catch (e) { if (e instanceof InputError) return e.message; throw e; }
  return '';
}
