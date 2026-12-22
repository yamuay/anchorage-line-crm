// 1人あての返信に付ける画像・動画。ブラウザ側で動く部分には、バッククォートと ${ } は使わない
import { SHARED } from './broadcast-client.js';
import { InputError, cleanBubbles } from './broadcast.js';

// LINEは1回の送信で5件まで。超えると2回に分かれて2通分になるため、本文を除いて4つまでにする
export const MAX_MEDIA = 4;

// 画面から来た添付（JSON）を確かめて整える
export function cleanMedia(raw) {
  if (!raw) return [];
  let list; try { list = JSON.parse(raw); } catch { list = null; }
  const ok = (b) => (b?.type === 'image' || b?.type === 'video') && typeof b.url === 'string' && (b.preview === undefined || typeof b.preview === 'string');
  if (typeof raw !== 'string' || !Array.isArray(list) || !list.every(ok)) throw new InputError('添付の指定が正しくありません。画面を開き直してください。');
  if (list.length > MAX_MEDIA) throw new InputError(`画像・動画は、画像URLも合わせて${MAX_MEDIA}つまでです。`);
  return list.length ? cleanBubbles(list) : [];
}

// 添付に、画像URLで指定した1枚を足す（合わせて4つまで）
export function withImage(files, image) {
  if (files.length + (image ? 1 : 0) > MAX_MEDIA) throw new InputError(`画像・動画は、画像URLも合わせて${MAX_MEDIA}つまでです。`);
  return image ? [...files, { type: 'image', url: image }] : files;
}

// 予約の一覧に出す文言。壊れた行があっても画面は開けるようにする
export function mediaLabels(raw, image) {
  try { return withImage(cleanMedia(raw), image).map((b) => (b.type === 'video' ? '[動画]' : '[画像]')); } catch { return ['[添付を読めません]']; }
}

export const REPLY_CSS = '<style>#reply textarea{box-sizing:border-box}.att{display:flex;flex-wrap:wrap;gap:10px}.att>div{display:flex;flex-direction:column;gap:4px;align-items:center}.err{background:#fde7e7;padding:8px;border-radius:6px}</style>';

export const REPLY_CLIENT = SHARED + String.raw`
const form = $('reply'), files = $('files'), media = C.media;
let sending = false;
const PAGE = form.action.replace(/\/reply(?=\?|$)/, ''); // 友だちの画面。送れずに /reply のまま出たときも、読み直しがこちらに向くようにする
if (/\/reply$/.test(location.pathname)) history.replaceState(null, '', PAGE);
const LIMIT = '画像・動画は、画像URLも合わせて' + C.max + 'つまでです。', count = () => media.length + (form.image.value.trim() ? 1 : 0);
function drawMedia() {
  const box = $('att'); box.textContent = '';
  media.forEach((b, i) => box.append(el('div', {}, [thumb(b), btn('外す', () => { media.splice(i, 1); drawMedia(); }, { className: 'sub' })])));
  form.media.value = media.length ? JSON.stringify(media) : '';
  files.disabled = busy > 0 || media.length >= C.max;
  form.image.readOnly = busy > 0; // 数を確かめたあとに、URL を足せないようにする
}
files.onchange = async () => {
  const list = [...files.files], state = (t) => { $('state').textContent = t; };
  if (!list.length) return;
  busy++; say('');
  const added = [], room = count() + list.length <= C.max; drawMedia();
  try {
    if (!room) throw new Error(LIMIT);
    for (const f of list) {
      const video = f.type.startsWith('video/'), b = { type: video ? 'video' : 'image', url: '' };
      try { await (video ? upVideo : upImage)(b, f, state); } catch (e) {
        throw new Error(f.name + '：' + e.message + (list.length > 1 ? ' いま選んだ' + list.length + 'つは、どれも添付していません。選び直してください。' : ''));
      }
      added.push(b);
    }
    media.push(...added); say(''); // 一部だけが付いたまま送られないように、全部そろってから付ける
  } catch (e) { say(e.message, true); } finally { busy--; files.value = ''; state(''); drawMedia(); }
};
form.addEventListener('submit', (e) => {
  const stop = (t) => { e.preventDefault(); say(t, true); };
  if (busy) return stop('アップロードが終わるまでお待ちください。');
  if (sending) return e.preventDefault(); // 二度押し
  if (!form.text.value.trim() && !media.length && !form.image.value.trim()) return stop('本文を入れるか、画像・動画を選んでください。');
  if (count() > C.max) return stop(LIMIT);
  sending = true;
});
// 送ったあとに「戻る」で前の画面が出たら、開き直す（送った内容をもう一度送らないように）
addEventListener('pageshow', (e) => { if (e.persisted && sending) location.replace(PAGE); sending = false; });
addEventListener('beforeunload', (e) => { if (busy) e.preventDefault(); });
drawMedia();
`;
