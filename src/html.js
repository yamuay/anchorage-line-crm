export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 小さな画像。押すと拡大・再生する（動画は押すまで読み込まない）
export const thumb = (kind, url, cover) => `<a class="thumb${kind === 'video' ? ' video' : ''}" href="${esc(url)}" target="_blank" rel="noreferrer">${kind === 'video' && !cover ? '' : `<img src="${esc(cover || url)}" alt="${kind === 'video' ? '動画' : '画像'}" loading="lazy">`}</a>`;
export const VIEWER = `<dialog id="viewer"></dialog><script>{const d=document.getElementById('viewer');
document.addEventListener('click',(e)=>{const a=e.target.closest('a.thumb');if(a){e.preventDefault();const v=a.classList.contains('video'),m=document.createElement(v?'video':'img');if(v){m.controls=true;m.autoplay=true;m.playsInline=true}m.src=a.href;const b=document.createElement('button');b.textContent='閉じる';b.onclick=()=>d.close();d.replaceChildren(m,b);d.showModal()}else if(e.target===d)d.close()});
d.addEventListener('close',()=>d.replaceChildren())}</script>`;
export const page = (title, body) => `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
body{font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;margin:0;background:#f5f5f5;color:#222}
main{max-width:900px;margin:0 auto;padding:16px}
.coupon{background:#fff;border:3px solid;border-radius:12px;overflow:hidden;max-width:480px;margin:0 auto}
.coupon h1{color:#fff;margin:0;padding:12px;font-size:18px}.coupon img{width:100%;display:block}
.badge{margin:12px;padding:8px;background:#e8f7ee;border-radius:6px;font-weight:bold;text-align:center}
.badge.used{background:#eee;color:#888}.desc{padding:0 12px 12px;line-height:1.7;font-size:14px}
button,.btn{white-space:nowrap;background:#06C755;color:#fff;border:0;border-radius:6px;padding:8px 14px;font-size:14px;cursor:pointer;text-decoration:none;display:inline-block}
button.use{display:block;margin:0 12px 12px;width:calc(100% - 24px);background:#666}
button.sub{background:#888}table{border-collapse:collapse;width:100%;background:#fff}
td,th{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left;font-size:14px;vertical-align:top}
nav a{margin-right:12px}input,select,textarea{font-size:14px;padding:6px}textarea{width:100%;min-height:120px}
.card{background:#fff;border-radius:8px;padding:12px;margin:12px 0}.tag{background:#eef;border-radius:4px;padding:1px 6px;margin-right:4px;font-size:12px}
.unread{background:#e53935;color:#fff;border-radius:10px;padding:1px 7px;font-size:12px;font-weight:bold}
.talk{background:#8cabd8;border-radius:8px;padding:12px;max-height:60vh;overflow-y:auto}
.msg{display:flex;flex-direction:column;align-items:flex-start;margin:8px 0}.msg.out{align-items:flex-end}
.bubble{background:#fff;border-radius:14px;padding:8px 12px;max-width:75%;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.5}
.out .bubble{background:#8de055}.msg img,.msg video{max-width:min(260px,75%);border-radius:10px}.msg img.stamp{width:110px}
.meta{font-size:11px;color:#234;margin-top:2px}.btnlabel{border-top:1px solid #0002;margin-top:6px;padding-top:4px;text-align:center}
.thumb{display:inline-block;position:relative;width:120px;height:90px;border-radius:8px;overflow:hidden;background:#555;vertical-align:top}.thumb img{width:100%!important;height:100%;max-width:none!important;object-fit:cover;border-radius:0!important;display:block}
.thumb.video::after{content:"▶";position:absolute;inset:0;margin:auto;width:36px;height:36px;line-height:36px;text-align:center;background:#000a;color:#fff;border-radius:50%;font-size:16px}.thumb.s{width:60px;height:45px}
#viewer{border:0;border-radius:10px;padding:10px;background:#222;text-align:center}#viewer::backdrop{background:#000b}#viewer img,#viewer video{max-width:88vw;max-height:78vh;display:block;margin:0 auto 10px}
.brand{font-weight:bold;font-size:17px;margin:0 0 8px}nav{line-height:2}nav a{white-space:nowrap}.small{font-size:12px;color:#666}.flash{background:#fff7d6;padding:8px;border-radius:6px}
</style></head><body><main>${body}</main></body></html>`;
