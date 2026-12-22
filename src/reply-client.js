// 1人あての返信に付ける画像・動画。ブラウザ側で動く部分には、バッククォートと ${ } は使わない
import { SHARED } from './broadcast-client.js';
import { InputError, cleanBubbles } from './broadcast.js';

// LINEは1回の送信で5件まで。超えると2回に分かれて2通分になるため、本文を除いて4つまでにする
export const MAX_MEDIA = 4;

// 画面から来た添付（JSON）を確かめて整える
export function cleanMedia(raw) {
  if (!raw) return [];
  let list; try { list = JSON.parse(raw); } catch { list = null; }
  if (!Array.isArray(list) || list.some((b) => b?.type !== 'image' && b?.type !== 'video')) throw new InputError('添付の指定が正しくありません。画面を開き直してください。');
  if (list.length > MAX_MEDIA) throw new InputError(`画像・動画は、画像URLも合わせて${MAX_MEDIA}つまでです。`);
  return list.length ? cleanBubbles(list) : [];
}

// 予約の一覧に出す文言。壊れた行があっても画面は開けるようにする
export function mediaLabels(raw) {
  try { return cleanMedia(raw).map((b) => (b.type === 'video' ? '[動画]' : '[画像]')); } catch { return ['[添付を読めません]']; }
}

// 1回の操作と内容から決まる、LINE の再送キー（UUIDの形）。同じ画面から同じ内容が2回来ても同じ値になる
export const newNonce = () => crypto.randomUUID();
export async function operationKey(nonce, parts) {
  const n = /^[\w-]{16,64}$/.test(nonce || '') ? nonce : newNonce();
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([n, ...parts]))))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const REPLY_CSS = '<style>#reply textarea{box-sizing:border-box}.att{display:flex;flex-wrap:wrap;gap:10px}.att>div{display:flex;flex-direction:column;gap:4px;align-items:center}.err{background:#fde7e7;padding:8px;border-radius:6px}</style>';

export const REPLY_CLIENT = SHARED + String.raw`
const form = $('reply'), files = $('files'), media = C.media;
let sending = false;
function drawMedia() {
  const box = $('att'); box.textContent = '';
  media.forEach((b, i) => box.append(el('div', {}, [thumb(b), btn('外す', () => { media.splice(i, 1); drawMedia(); }, { className: 'sub' })])));
  form.media.value = media.length ? JSON.stringify(media) : '';
  files.disabled = busy > 0 || media.length >= C.max;
}
files.onchange = async () => {
  const list = [...files.files], state = (t) => { $('state').textContent = t; };
  if (!list.length) return;
  busy++; files.disabled = true; say('');
  try {
    if (media.length + list.length > C.max) throw new Error('画像・動画は' + C.max + 'つまでです。');
    for (const f of list) {
      const video = f.type.startsWith('video/'), b = { type: video ? 'video' : 'image', url: '' };
      await (video ? upVideo : upImage)(b, f, state);
      media.push(b); drawMedia();
    }
    say('');
  } catch (e) { say(e.message, true); } finally { busy--; files.value = ''; state(''); drawMedia(); }
};
form.addEventListener('submit', (e) => {
  const stop = (t) => { e.preventDefault(); say(t, true); };
  if (busy) return stop('アップロードが終わるまでお待ちください。');
  if (sending) return e.preventDefault(); // 二度押し
  if (!form.text.value.trim() && !media.length && !form.image.value.trim()) return stop('本文を入れるか、画像・動画を選んでください。');
  sending = true;
});
addEventListener('pageshow', () => { sending = false; });
addEventListener('beforeunload', (e) => { if (busy) e.preventDefault(); });
drawMedia();
`;
