// 1人あての返信に付ける画像・動画。ブラウザ側で動く部分。バッククォートと ${ } は使わない
import { SHARED } from './broadcast-client.js';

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
