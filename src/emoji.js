// プロラインの絵文字名 → Unicode絵文字（LINE絵文字のIDが不明なため近いものに置換）
export const MAP = {
  'please!': '🙏', 'moon grin': '😁', 'eyes': '👀', 'oops': '😅', 'content': '😌',
  'moon excited': '🤩', 'joyful': '😆', 'good': '👍', 'raising hand': '🙋', 'movie slate': '🎬',
  'sparkling eyes': '✨', 'shiny': '✨', 'love': '😍', 'hahaha': '🤣', 'blush': '😊', 'PC': '💻',
  'ok gesture': '🙆', 'moon big eyes': '😳', 'happy': '😊', 'sunny': '☀️', 'smartphone': '📱',
  'small yellow diamond': '🔸', 'moon wink': '😉', 'explaining': '☝️', 'ear': '👂', 'cony kiss': '😘',
  'book': '📖', 'tear': '😢', 'surprise': '😲', 'shocked': '😱', 'scream': '😱', 'rock': '🤘',
  'relief': '😌', 'red nosed reindeer': '🦌', 'praying': '🙏', 'novice driver badge': '🔰',
  'moon with tongue out': '😜', 'moon stone face': '😐', 'moon apology': '🙇', 'grin': '😁',
  'glad': '😄', 'gingerbread man': '🍪', 'cony smile': '😊', 'bittersmile': '😅', 'ah...': '😩',
  'fire': '🔥', 'beer': '🍺', 'cony heart eyes': '😍', 'Cony interested': '🤩', 'moon heart eyes': '😍', 'drop': '💧',
  'moon smirk': '😏', 'snowman': '⛄', 'paper': '📄', 'exasperated': '😤', 'halloween': '🎃', 'moon and stars': '🌙',
  'sally heart eyes': '😍', 'xmas tree': '🎄', 'pop question': '❓', 'Cony streaming tears': '😭', 'moon troubled': '😟',
  'attracted': '😍', 'brr': '🥶', 'sad': '😢', 'wave': '🌊', 'spa': '♨️', 'blowkiss': '😘', 'pop 7': '7️⃣', 'kiss': '💋', 'at last!': '🎉',
  'pig face': '🐷', 'nom nom': '😋', 'bed': '🛏️', 'pop exclamation': '❗', 'haha': '😄', 'dash': '💨', 'moon unwell': '🤢', 'hand pointing up': '👆',
  'bicycle': '🚲', 'duckling': '🐥', 'tongue out': '😛', 'light bulb': '💡', 'crown': '👑', 'moon sick': '🤒', 'baseball': '⚾', 'rain': '☔',
  'gasp!': '😮', 'heart eyes potato': '😍', 'ghost': '👻', 'half dead': '😵', 'flower': '🌸', 'school': '🏫',
  'TV': '📺', 'LINE messenger': '💬', '?': '❓',
};
export function convertEmoji(text) {
  return text.replace(/\(([^()\n]{1,30})\)/g, (all, name) => MAP[name] ?? all);
}
