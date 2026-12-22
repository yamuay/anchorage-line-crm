// LINE Messaging API の最小クライアント
const API = 'https://api.line.me/v2/bot';

export async function verifySignature(secret, body, signature) {
  if (!signature) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return expected === signature;
}

export class Line {
  // stopped：プロラインへ切り戻している間など、お客様への送信をすべて止める（docs/webhook-failover.md）
  constructor(token, fetcher = (...a) => fetch(...a), stopped = false) { this.token = token; this.fetch = fetcher; this.calls = 0; this.stopped = stopped; }
  async call(method, path, body, retryKey) {
    if (this.stopped && method !== 'GET') throw Object.assign(new Error('アンカレ・ステップからの送信を止めています。'), { status: 403 });
    this.calls++;
    const res = await this.fetch(API + path, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(retryKey ? { 'X-Line-Retry-Key': retryKey } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw Object.assign(new Error(`LINE ${method} ${path} ${res.status}: ${await res.text()}`), { status: res.status });
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  }
  // LINEは1回5件まで
  // retryKey は5件までのときだけ使える（同じキーで送り直しても二重に届かない）
  // silent は、相手のスマホで通知を鳴らさずに届ける
  async push(to, messages, retryKey, { silent = false } = {}) {
    for (let i = 0; i < messages.length; i += 5) await this.call('POST', '/message/push', { to, messages: messages.slice(i, i + 5), ...(silent ? { notificationDisabled: true } : {}) }, messages.length <= 5 ? retryKey : undefined);
  }
  async reply(replyToken, messages) {
    return this.call('POST', '/message/reply', { replyToken, messages: messages.slice(0, 5) });
  }
  async multicast(to, messages, retryKey) {
    for (let i = 0; i < to.length; i += 500) await this.call('POST', '/message/multicast', { to: to.slice(i, i + 500), messages }, to.length <= 500 ? retryKey : undefined);
  }
  // お客様が送った画像・動画の中身（変換中などでまだ無いときは null）
  async content(messageId) {
    const res = await this.fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, { headers: { Authorization: `Bearer ${this.token}` } });
    return res.status === 200 ? res : null;
  }
  // 今月の通数（limit が null なら上限なし）
  async quota() {
    const [q, c] = await Promise.all([this.call('GET', '/message/quota'), this.call('GET', '/message/quota/consumption')]);
    return { limit: q.type === 'limited' ? q.value : null, used: c.totalUsage || 0 };
  }
  profile(userId) { return this.call('GET', `/profile/${userId}`); }
  linkMenu(userId, richMenuId) { return this.call('POST', `/user/${userId}/richmenu/${richMenuId}`); }
}
