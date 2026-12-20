// 切替日に実行：友だち全員の既定リッチメニューを新システムのものにする
// 使い方: LINE_CHANNEL_ACCESS_TOKEN=xxx node scripts/set-default-menu.mjs <richMenuId>
const [id] = process.argv.slice(2);
if (!id) { console.error('richMenuId を指定してください'); process.exit(1); }
const res = await fetch(`https://api.line.me/v2/bot/user/all/richmenu/${id}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}` },
});
console.log(res.status, await res.text());
