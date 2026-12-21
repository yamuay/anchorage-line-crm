// シナリオ編集画面の、ブラウザ側で動く部分。バッククォートと ${ } は使わない
// 画面では「その通の前に待つ時間」で扱い、保存するときに「送ったあとの待ち時間」に直す
import { SHARED } from './broadcast-client.js';

export const CLIENT = SHARED + String.raw`
const API = '/admin/scenarios/';
let steps = C.steps, dirty = false;
const UNITS = [['s', '秒後'], ['m', '分後'], ['h', '時間後'], ['d', '日後の時刻']];
const unitOf = (w) => ['s', 'm', 'h', 'd'].find((u) => w[u] != null) || 's';
const waitText = (w, first) => { const u = unitOf(w), n = Number(w[u]) || 0; return u === 'd' ? (n ? n + '日後' : '当日') + 'の' + (w.at || '--:--') : n ? n + { s: '秒後', m: '分後', h: '時間後' }[u] : first ? '登録後すぐ' : 'すぐ'; };
function changed() { dirty = true; steps.forEach((s) => s.refresh && s.refresh()); }
function waitInput(w) {
  const n = el('input', { type: 'number', min: 0, value: w[unitOf(w)] || 0, style: 'width:80px' }), t = el('input', { type: 'time', value: w.at || '18:00' });
  const u = el('select', {}, UNITS.map(([v, l]) => el('option', { value: v, textContent: l, selected: v === unitOf(w) })));
  const put = () => { ['s', 'm', 'h', 'd', 'at'].forEach((k) => delete w[k]); w[u.value] = n.value === '' ? '' : Number(n.value); t.hidden = u.value !== 'd'; if (u.value === 'd') w.at = t.value; };
  t.hidden = u.value !== 'd'; [n, t, u].forEach((x) => { x.oninput = () => { put(); changed(); }; });
  return el('span', {}, [n, ' ', u, ' ', t]);
}
function tagInput(s, key, label) {
  const i = el('input', { value: (s[key] || []).join('、'), placeholder: '複数は「、」で区切る', size: 28 }); i.setAttribute('list', 'tags');
  i.oninput = () => { s[key] = i.value.split(/[、,]/).map((x) => x.trim()).filter(Boolean); changed(); };
  return el('p', {}, [el('label', {}, [label + ' ', i])]);
}
const blank = () => ({ wait: { d: 1, at: '18:00' }, messages: [{ type: 'text', text: '' }], tagsAdd: [], tagsRemove: [], fixed: [], open: true });
const TYPES = { text: 'テキスト', image: '画像', video: '動画', buttons: 'ボタン付きの質問' };
function stepCard(s, i) {
  const title = el('b'), sub = el('span', { className: 'small' }), view = el('div', { className: 'talk' }), list = el('div');
  s.refresh = () => {
    title.textContent = (i + 1) + '通目'; const t = s.messages.find((m) => m.text);
    sub.textContent = ' ' + waitText(s.wait, !i) + '　' + (t ? sample(t.text).replace(/\s+/g, ' ').slice(0, 34) : '');
    view.textContent = '';
    s.messages.forEach((b) => { let x;
      if (b.type === 'text' || b.type === 'buttons') x = el('div', { className: 'bubble', textContent: sample(b.text) || '（本文）' }, (b.labels || []).map((l) => el('div', { className: 'btnlabel', textContent: l })));
      else x = b.url ? thumb(b) : el('div', { className: 'ph', textContent: TYPES[b.type] });
      view.append(el('div', { className: 'msg in' }, [x])); });
  };
  const add = el('div', { className: 'row' });
  const drawList = () => {
    list.textContent = '';
    s.messages.forEach((b, k) => {
      const move = (d) => { s.messages.splice(k + d, 0, s.messages.splice(k, 1)[0]); changed(); drawList(); };
      const card = el('div', { className: 'bb' }, [el('header', {}, [el('b', { textContent: TYPES[b.type] }), btn('↑', () => move(-1), { disabled: !k, title: '上へ' }), btn('↓', () => move(1), { disabled: k === s.messages.length - 1, title: '下へ' }),
        btn('削除', () => { if (!(b.text || b.url) || confirm('この吹き出しを削除しますか？' + (b.type === 'buttons' ? '\nボタン付きの質問は、この画面では作り直せません。' : ''))) { s.messages.splice(k, 1); changed(); drawList(); } })])]);
      if (b.type === 'buttons') {
        const a = el('textarea', { value: b.text, maxLength: C.maxText }); a.oninput = () => { b.text = a.value; changed(); };
        card.append(a, el('p', { className: 'small', textContent: 'ボタン：' + b.labels.join(' ／ ') + '（ボタンは、この画面では変えられません）' }));
      } else editor(card, b);
      list.append(card);
    });
    add.textContent = ''; add.append('吹き出しを追加');
    ['text', 'image', 'video'].forEach((t) => add.append(btn(TYPES[t], () => { s.messages.push(t === 'text' ? { type: t, text: '' } : { type: t, url: '' }); changed(); drawList(); }, { disabled: s.messages.length >= C.max })));
  };
  drawList();
  const move = (d) => { steps.splice(i + d, 0, steps.splice(i, 1)[0]); changed(); draw(); };
  const silent = el('input', { type: 'checkbox', checked: !!s.silent }); silent.onchange = () => { s.silent = silent.checked; changed(); };
  const tools = el('div', { className: 'tools' }, [btn('↑ 前へ', () => move(-1), { disabled: !i }), btn('↓ 後ろへ', () => move(1), { disabled: i === steps.length - 1 }),
    btn('複製', () => { const c = JSON.parse(JSON.stringify(s)); delete c.from; c.open = true; c.fixed = []; c.messages = c.messages.filter((m) => m.type !== 'buttons'); c.messages.forEach((m) => delete m.src); if (!c.messages.length) c.messages.push({ type: 'text', text: '' }); steps.splice(i + 1, 0, c); changed(); draw(); }, { disabled: steps.length >= C.maxSteps }),
    btn('この通を削除', () => { if (confirm((i + 1) + '通目を削除しますか？' + (s.fixed.length ? '\nこの通で行う「' + s.fixed.join('」「') + '」もなくなります。' : ''))) { steps.splice(i, 1); changed(); draw(); } }, { disabled: steps.length < 2 })]);
  const test = btn('この通を管理者にテスト送信', async () => {
    if (busy) return say('アップロードが終わるまでお待ちください。', true);
    if (s.messages.some((m) => m.type === 'buttons') && !confirm('テストで届くボタンを押すと、実際のお客様と同じように、シナリオの開始・停止やタグの変更が動きます。送りますか？')) return;
    test.disabled = true; say('');
    try { const r = await post('test', { id: C.id, step: pack(s, {}) }); say((r.ok.length ? 'テスト送信しました：' + r.ok.join('、') : '') + (r.ng.length ? '\n送れませんでした：' + r.ng.join('\n') : ''), !r.ok.length); }
    catch (e) { say(e.message, true); } finally { test.disabled = false; } });
  const when = el('p', {}, [i ? '前の通を送ってから ' : '登録されてから ', waitInput(s.wait)]);
  const body = el('div', { className: 'bc' }, [el('div', {}, [tools, when, i ? '' : el('p', { className: 'small', textContent: '前のシナリオから自動で進んできた人には、待たずにすぐ送ります。' }), list, add,
    tagInput(s, 'tagsAdd', '送ったら付けるタグ'), tagInput(s, 'tagsRemove', '送ったら外すタグ'), el('p', {}, [el('label', {}, [silent, ' 通知を鳴らさずに送る'])]),
    s.fixed.length ? el('p', { className: 'small', textContent: 'この通で行うこと（この画面では変えられません）：' + s.fixed.join('、') }) : '', C.canEdit ? test : '']), el('div', { className: 'phone' }, [el('b', { textContent: 'プレビュー' }), view])]);
  const d = el('details', { className: 'card', open: !!s.open }, [el('summary', {}, [title, sub]), body]); d.ontoggle = () => { s.open = d.open; };
  s.refresh(); return d;
}
function draw() { const box = $('steps'); box.textContent = ''; steps.forEach((s, i) => box.append(stepCard(s, i))); $('add').disabled = steps.length >= C.maxSteps; }
const pack = (s, after) => ({ from: s.from, after, messages: s.messages.map((m) => ({ type: m.type, text: m.text, url: m.url, preview: m.preview, src: m.src })), tagsAdd: s.tagsAdd, tagsRemove: s.tagsRemove, silent: !!s.silent });
$('add').onclick = () => { steps.push(blank()); changed(); draw(); $('steps').lastChild.scrollIntoView({ block: 'start' }); };
$('end').append(waitInput(C.end)); $('next').onchange = () => { changed(); $('endbox').hidden = !$('next').value; }; $('endbox').hidden = !$('next').value;
$('name').oninput = changed; document.querySelectorAll('[name=stop]').forEach((x) => { x.onchange = changed; });
if ($('save')) $('save').onclick = async () => {
  if (busy) return say('アップロードが終わるまでお待ちください。', true);
  const order = steps.map((s) => s.from).filter((x) => x != null), shifted = order.length !== C.had || order.some((x, i) => x !== i) || steps.some((s, i) => s.from == null && i < C.had);
  if (C.active && !confirm('いま' + C.active + '人に配信中です。保存すると、これから送る分から新しい内容になります。次の1通の送信時刻は、すでに決まっている時刻のままです。' + (shifted ? '\n\n通の追加・削除・並べ替えがあります。配信中の人は、次に送る予定だった通から続けます。並べ替えた場合は、同じ通がもう一度届いたり、届かない通が出たりすることがあります。' : '') + '\n\n保存しますか？')) return;
  $('save').disabled = true; say('');
  try {
    const r = await post('save', { id: C.id, rev: C.rev, name: $('name').value, next: $('next').value, stopOnStart: [...document.querySelectorAll('[name=stop]:checked')].map((x) => x.value), start: steps[0].wait, steps: steps.map((s, i) => pack(s, i < steps.length - 1 ? steps[i + 1].wait : C.end)) });
    dirty = false; location.href = '/admin/scenarios?id=' + r.id + '&done=save';
  } catch (e) { say(e.message, true); $('save').disabled = false; $('msg').scrollIntoView({ block: 'nearest' }); }
};
addEventListener('beforeunload', (e) => { if (dirty || busy) e.preventDefault(); });
draw();
`;
