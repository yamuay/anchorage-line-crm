// 一斉配信とシナリオ編集で共通の、ブラウザ側で動く部分。バッククォートと ${ } は使わない
// 使う側で、const API（保存先）と function changed()（内容が変わったとき）を用意する
export const SHARED = String.raw`
const C = JSON.parse(document.getElementById('cfg').textContent);
const $ = (id) => document.getElementById(id);
const el = (tag, props, kids) => { const e = Object.assign(document.createElement(tag), props || {}); (kids || []).forEach((k) => e.append(k)); return e; };
let busy = 0;
const post = async (path, body) => {
  const r = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: '通信に失敗しました（' + r.status + '）' }));
  if (!r.ok) throw new Error(j.error || '失敗しました（' + r.status + '）');
  return j;
};
const say = (text, bad) => { const m = $('msg'); m.textContent = text; m.className = bad ? 'err' : 'flash'; m.hidden = !text; };
const emoji = (s) => s.replace(/\(([^()\n]{1,30})\)/g, (a, n) => Object.hasOwn(C.map, n) ? C.map[n] : a);
const sample = (s) => emoji(s.replaceAll('[[name]]', '山田 花子さん').replaceAll('[[store]]', 'アンカレッジ大橋').replace(/\[\[coupon:(trial|join)\]\]/g, location.origin + '/c/xxxxxxxx'));
function thumb(b) {
  const a = el('a', { className: 'thumb' + (b.type === 'video' ? ' video' : ''), href: b.url, target: '_blank', rel: 'noreferrer' });
  a.append(el('img', { loading: 'lazy', alt: b.type === 'video' ? '動画' : '画像', src: b.type === 'video' ? b.preview || '/media/video-preview.jpg' : b.preview || b.url }));
  return a;
}
function insert(area, text) {
  const s = area.selectionStart, e = area.selectionEnd;
  area.value = area.value.slice(0, s) + text + area.value.slice(e);
  area.focus(); area.selectionStart = area.selectionEnd = s + text.length;
  area.dispatchEvent(new Event('input'));
}
const btn = (label, fn, props) => el('button', Object.assign({ type: 'button', textContent: label, onclick: fn }, props || {}));
// 吹き出し1つ分の入力欄
function editor(card, b) {
  if (b.type === 'text') {
    const count = el('span', { className: 'small' });
    const area = el('textarea', { value: b.text, maxLength: C.maxText, placeholder: '本文を入力' });
    const n = () => { count.textContent = area.value.length + ' / ' + C.maxText + '文字'; };
    area.oninput = () => { b.text = area.value; n(); changed(); }; n();
    const emo = el('div', { className: 'emo', hidden: true });
    card.append(el('div', { className: 'tools' }, Object.entries(C.fields).map(([k, l]) => btn('＋' + l, () => insert(area, k))).concat(btn('😊 絵文字', () => { if (!emo.firstChild) emo.append(...C.emoji.map((x) => btn(x, () => insert(area, x)))); emo.hidden = !emo.hidden; }))), emo, area, count);
  } else {
    const image = b.type === 'image', state = el('span', { className: 'small' });
    const cover = el('div', { className: 'cover' });
    const show = () => { cover.textContent = ''; if (b.url) cover.append(thumb(b)); }; show();
    const url = el('input', { type: 'url', value: b.url || '', placeholder: 'または https:// で始まるURL' });
    url.onchange = () => { b.url = url.value.trim(); delete b.preview; changed(); show(); };
    const pick = (accept, fn) => { const f = el('input', { type: 'file', accept }); f.onchange = async () => {
      if (!f.files[0]) return; busy++; say('');
      try { await fn(f.files[0], (t) => { state.textContent = t; }); state.textContent = 'アップロードしました'; url.value = b.url || ''; changed(); show(); }
      catch (e) { state.textContent = ''; say(e.message, true); } finally { busy--; f.value = ''; } }; return f; };
    card.append(el('p', {}, [el('label', {}, [(image ? '画像を選ぶ（JPEG・PNG、10MBまで） ' : '動画を選ぶ（MP4、200MBまで） '), pick(image ? 'image/jpeg,image/png' : 'video/mp4', (f, s) => image ? upImage(b, f, s) : upVideo(b, f, s))])]), state, cover, url);
    if (!image) card.append(el('p', {}, [el('label', {}, ['表紙の画像を変える（任意） ', pick('image/jpeg,image/png', async (f) => { b.preview = await small(await bitmap(f)); })])]),
      el('p', { className: 'small', textContent: '表紙は、動画の最初の場面から自動で作ります。作れないときは標準の画像になります。' }));
  }
}
// ---- アップロード ----
async function send(query, body) {
  const r = await fetch('/admin/broadcast/upload?' + new URLSearchParams(query), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'アップロードに失敗しました（' + r.status + '）');
  return j;
}
const bitmap = (f) => createImageBitmap(f).catch(() => { throw new Error('画像を読み込めませんでした。JPEGかPNGを選んでください。'); });
async function jpeg(src, w, h, edge, limit) {
  for (let size = edge, q = 0.88; ; size *= 0.8, q -= 0.05) {
    const k = Math.min(1, size / Math.max(w, h)), c = el('canvas', { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', Math.max(q, 0.5)));
    if (blob && blob.size <= limit) return blob;
    if (size < 200) throw new Error('画像を小さくできませんでした。');
  }
}
// LINEの一覧用プレビューは1MBまで
const small = async (src, w, h) => (await send({ step: 'image' }, await jpeg(src, w || src.width, h || src.height, 1024, 900000))).url;
async function upImage(b, f, state) {
  if (!/^image\/(jpeg|png)$/.test(f.type)) throw new Error('画像はJPEGかPNGを選んでください。');
  state('アップロード中…');
  const bmp = await bitmap(f), over = f.size > 10 * 1024 * 1024;
  const url = (await send({ step: 'image' }, over ? await jpeg(bmp, bmp.width, bmp.height, 4096, 9500000) : f)).url;
  const p = f.size > 1000000 ? await small(bmp) : url;
  b.url = url; if (p === url) delete b.preview; else b.preview = p;
}
async function cover(f) {
  const v = el('video', { muted: true, playsInline: true, preload: 'auto' });
  const wait = (ev) => new Promise((r, j) => { v['on' + ev] = r; v.onerror = j; setTimeout(j, 8000); });
  try {
    const ready = wait('loadeddata'); v.src = URL.createObjectURL(f); await ready;
    const s = wait('seeked'); v.currentTime = Math.min(0.5, (v.duration || 1) / 2); await s;
    return await small(v, v.videoWidth, v.videoHeight);
  } finally { URL.revokeObjectURL(v.src); }
}
async function upVideo(b, f, state) {
  if (f.type !== 'video/mp4') throw new Error('動画はMP4を選んでください（iPhoneのMOVは使えません）。');
  if (f.size > 200 * 1024 * 1024) throw new Error('動画は200MBまでです。');
  const PART = 8 * 1024 * 1024, all = Math.ceil(f.size / PART), parts = [];
  const { key, id } = await send({ step: 'start', size: f.size });
  for (let n = 1; n <= all; n++) {
    state('アップロード中… ' + Math.round((n - 1) / all * 100) + '%');
    for (let t = 1; ; t++) { try { parts.push(await send({ step: 'part', key, id, n }, f.slice((n - 1) * PART, n * PART))); break; } catch (e) { if (t >= 3 || n === 1) throw e; } }
  }
  const { url } = await send({ step: 'done', key, id }, JSON.stringify({ parts }));
  b.url = url; delete b.preview; state('表紙を作成中…');
  try { b.preview = await cover(f); } catch (e) { /* 標準の表紙を使う */ }
}
`;

// 一斉配信の画面で、ブラウザ側で動く部分。バッククォートと ${ } は使わない
export const CLIENT = SHARED + String.raw`
const API = '/admin/broadcast/';
let bubbles = C.bubbles, draftId = C.draftId, dirty = false, tested = '';
const nonce = crypto.randomUUID();
function changed() { dirty = true; preview(); }
function preview() {
  const box = $('preview'); box.textContent = '';
  bubbles.forEach((b) => {
    let x;
    if (b.type === 'text') x = el('div', { className: 'bubble', textContent: sample(b.text) || '（本文）' });
    else if (!b.url) x = el('div', { className: 'ph', textContent: b.type === 'image' ? '画像' : '動画' });
    else x = thumb(b);
    box.append(el('div', { className: 'msg in' }, [x]));
  });
}
function draw() {
  const box = $('bubbles'); box.textContent = '';
  bubbles.forEach((b, i) => {
    const move = (d) => { bubbles.splice(i + d, 0, bubbles.splice(i, 1)[0]); changed(); draw(); };
    const head = el('header', {}, [el('b', { textContent: (i + 1) + '. ' + { text: 'テキスト', image: '画像', video: '動画' }[b.type] }),
      btn('↑', () => move(-1), { disabled: !i, title: '上へ' }), btn('↓', () => move(1), { disabled: i === bubbles.length - 1, title: '下へ' }),
      btn('削除', () => { if (!(b.text || b.url) || confirm('この吹き出しを削除しますか？')) { bubbles.splice(i, 1); changed(); draw(); } })]);
    const card = el('div', { className: 'bb' }, [head]);
    editor(card, b);
    box.append(card);
  });
  document.querySelectorAll('[data-add]').forEach((x) => { x.disabled = bubbles.length >= C.max; });
}
// ---- 操作 ----
document.querySelectorAll('[data-add]').forEach((x) => { x.onclick = () => { bubbles.push(x.dataset.add === 'text' ? { type: 'text', text: '' } : { type: x.dataset.add, url: '' }); changed(); draw(); }; });
const act = (id, fn) => { $(id).onclick = async () => {
  if (busy) return say('アップロードが終わるまでお待ちください。', true);
  const b = $(id); b.disabled = true; say('');
  try { await fn(); } catch (e) { say(e.message, true); } finally { b.disabled = false; $('msg').scrollIntoView({ block: 'nearest' }); } }; };
act('save', async () => { const r = await post('save', { id: draftId, title: $('title').value, bubbles }); draftId = r.id; dirty = false; history.replaceState(null, '', '?draft=' + r.id); say('下書きを保存しました。'); });
act('test', async () => {
  const now = JSON.stringify(bubbles), r = await post('test', { bubbles });
  if (r.ok.length) tested = now;
  say((r.ok.length ? 'テスト送信しました：' + r.ok.join('、') + '\nLINEで見え方を確認してください。' : '') + (r.ng.length ? '\n送れませんでした：' + r.ng.join('\n') : ''), !r.ok.length);
});
// ---- 送信先・予約・計測 ----
const seg = { all: [], any: [], none: [] };
const segment = () => ({ ...seg, store: $('s-store').value, member: $('s-member').value, from: $('s-from').value, to: $('s-to').value });
const target = () => $('target').value === 'custom' ? segment() : $('target').value;
let counted = null; // 数えたときの条件と人数
const uncount = () => { counted = null; $('segcount').textContent = ''; };
function drawTags(k) { const box = $('tags-' + k); box.textContent = ''; seg[k].forEach((t) => box.append(btn(t + ' ×', () => { seg[k] = seg[k].filter((x) => x !== t); uncount(); drawTags(k); }, { className: 'sub' }), ' ')); }
if ($('send')) {
  $('target').onchange = () => { $('seg').hidden = $('target').value !== 'custom'; };
  $('track').onchange = () => { $('person').hidden = $('track').value !== 'person'; };
  $('at').onchange = () => { $('send').textContent = $('at').value ? '予約する' : '送信する'; };
  document.querySelectorAll('[data-addtag]').forEach((x) => { x.onclick = () => { const k = x.dataset.addtag, i = document.querySelector('[data-tag=' + k + ']'), v = i.value.trim(); if (v && !seg[k].includes(v)) { seg[k].push(v); uncount(); drawTags(k); } i.value = ''; }; });
  ['s-store', 's-member', 's-from', 's-to'].forEach((i) => { $(i).onchange = uncount; });
  act('count', async () => { const s = segment(), r = await post('count', { target: s }); counted = { key: JSON.stringify(s), n: r.count }; $('segcount').textContent = r.count + '人'; });
  act('send', async () => {
  const t = $('target'), custom = t.value === 'custom', at = $('at').value;
  if (custom && document.querySelector('[data-tag=all]').value + document.querySelector('[data-tag=any]').value + document.querySelector('[data-tag=none]').value) throw new Error('入力中のタグがあります。「追加」を押すか、消してください。');
  if (custom && (!counted || counted.key !== JSON.stringify(segment()))) throw new Error('先に「人数を数える」を押してください。');
  const count = custom ? counted.n : C.counts[t.value];
  if (!$('ok').checked) throw new Error('確認のチェックを入れてください。');
  const warn = (tested === JSON.stringify(bubbles) ? '' : '※ 今の内容は、まだテスト送信していません。\n') + (C.left != null && count > C.left ? '※ 今月の残りは' + C.left + '通です。足りない分は送れません。\n' : '');
  if (!confirm((warn ? warn + '\n' : '') + (custom ? '条件に合う人' : C.names[t.value]) + '（' + count + '人）に' + (at ? at.replace('T', ' ') + ' に送信する予約をします。\n' : '送信します。\n') + count + '通を使います。' + (at ? '送信前なら取り消せます。' : '送信後は取り消せません。'))) return;
  const track = $('track').value ? { mode: $('track').value, tag: $('track').value === 'person' ? $('t-tag').value : '', scenario: $('track').value === 'person' ? $('t-scenario').value : '' } : null;
  const r = await post('send', { target: target(), at: at || null, track, count, bubbles, title: $('title').value, nonce, confirm: true });
  dirty = false; location.href = '/admin/broadcast?id=' + r.id;
  });
}
$('title').oninput = () => { dirty = true; };
addEventListener('beforeunload', (e) => { if (dirty || busy) e.preventDefault(); });
draw(); preview();
`;

// 送信中の画面：開いている間、続きを送り続ける
export const RUNNER = String.raw`
const R = JSON.parse(document.getElementById('run').textContent);
(async () => { let miss = 0;
  while (miss < 5) {
    try {
      const r = await fetch('/admin/broadcast/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(R) });
      if (!r.ok) throw new Error(r.status);
      const p = await r.json(); miss = 0;
      document.getElementById('bar').value = p.total - p.waiting; document.getElementById('now').textContent = (p.total - p.waiting) + ' / ' + p.total + '人';
      if (p.status !== 'sending') return location.reload();
    } catch (e) { miss++; }
    await new Promise((r) => setTimeout(r, 1200));
  } })();`;
