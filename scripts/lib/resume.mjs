// プロラインの履歴から「どのシナリオの何通目まで送られたか」を読み取り、CRMで続きから再開する位置を決める（通信も書き込みもしない）
import { SCENARIOS, computeAt } from '../../src/engine.js';
import { REPLIES } from '../../src/config/content.js';
import { directionOf, timeOf } from './proline.mjs';

// シナリオ → 各ステップのプロラインのテンプレートID（文面の照合で確認済み、2026-12-19）
export const TEMPLATES = {
  1: ['XNVgGoHcjB'], 4: ['cB4KqdMtTv'], 26: ['NQVyPTHweC'], 25: ['x8aJCiSc7K'], 33: ['C2x9k6vOqU', 'd84QsGVJ39'],
  35: ['dg0QAtdIWy'], 36: ['DJMV8dRXN4'], 38: ['af5hlrMybG'], 39: ['dgdfWlPH7y'],
  37: ['jcCUsESDMF'], 40: ['wr06gpJaUq'], 41: ['T435pMLcJB'], 42: ['AjKWJHUNBw'],
  21: ['q0wV5Pumx4', 'X5zYvUpX7f', 'NNgon1CWcx', 'a9maWQY7JD'], 17: ['GAh8FxYDBJ', 'aPOk9m5L36', 'd0AHuSFNMs'],
  53: ['M6auOLejls', 'GJCHY5gUhV'], 30: ['IVDaRXpfTE', 'GWb3EsfgUo', 'NBfCQp2U4Y'],
  44: ['GdPXear79E', 'srOJix58YS', 'SA8YD0ICdn', 'JRerHkE9Pn', 'tTGWh0AO5y', 'bJUoFR36q2', 'zVr4DyJ0cM', 'DTXW7LkdSw', 'nAuRM1iLXs', 'GEfdLVxZte',
    'qyPBEkhj3M', 'FAi7ecN4mt', 'LunChGDHxV', 'tAorHsczaG', 'wylmJwNSju', 'Moa4UZX7pN', 'w9DTv6qPWy', 'YR2E4sLbOQ', 'D3Ont8vxJs'],
};
export const STEP_OF = new Map(Object.entries(TEMPLATES).flatMap(([s, ids]) => ids.map((id, i) => [id, [s, i]])));

const GRACE = 30 * 60e3; // プロラインは予定より15分ほど早く送ることがある
// プロラインは「ちょうど7日後」に送っている（CRMの設定は7日後の22:00）。止まっているかの判定だけに使う
const PROLINE_WAIT = { '53#0': { h: 168 } };
// このシナリオの送信があれば、止まったと分かるシナリオ
export const STOPS = {};
const stop = (s, list) => { STOPS[s] = [...new Set([...(STOPS[s] || []), ...list])]; };
for (const [s, sc] of Object.entries(SCENARIOS)) stop(s, sc.stopOnStart || []);
for (const r of Object.values(REPLIES)) for (const s of r.start || []) stop(s, (r.stop || []).filter((x) => x !== s));

// room: 1人分の履歴。until: プロラインの配信を止め終わった時刻（epoch ms）。from: 止め始めた時刻（止める作業の間に予定が来た人を「止まっている」とまちがえないため）。戻り値: [{ scenario, step, next_at }]
export function resumePoints(room, until, from = until) {
  const sent = [], keywords = [];
  for (const m of room) {
    const at = timeOf(m);
    if (at == null || at > until) continue;
    const s = STEP_OF.get(m.message_template_id);
    if (s) sent.push({ at, scenario: s[0], index: s[1] });
    else if (directionOf(m) === 'in' && String(m.content || '').trim() === '#入会特典クーポン') keywords.push(at);
  }
  sent.sort((a, b) => a.at - b.at || a.index - b.index);
  const last = new Map();
  for (const x of sent) last.set(x.scenario, x);
  const out = [];
  for (const [scenario, x] of last) {
    const sc = SCENARIOS[scenario], step = x.index + 1;
    if (step >= sc.steps.length && !sc.next) continue; // 最後まで送り終えて、次のシナリオもない
    if (sent.some((y) => y.at > x.at && (STOPS[y.scenario] || []).includes(scenario))) continue;
    if (step >= sc.steps.length && sent.some((y) => y.at >= x.at && y.scenario === sc.next && y.index === 0)) continue; // 次へ移動済み
    const after = sc.steps[x.index].after;
    if (computeAt(x.at, PROLINE_WAIT[`${scenario}#${x.index}`] || after) < from - GRACE) continue; // 予定を過ぎても送られていない＝止まっている
    out.push({ scenario, step, next_at: computeAt(x.at, after) });
  }
  // 別のシナリオの通と一緒に始まるシナリオ（4・35・36・38・39 番のあとの 44 番は 10 分後）。始まる前に止めた人は、1 通目の記録が無いので、ここで足す
  for (const x of sent) for (const s of SCENARIOS[x.scenario].steps[x.index].startOthers || []) {
    const at = computeAt(x.at, SCENARIOS[s].start);
    if (at >= from - GRACE && !out.some((o) => o.scenario === s) && !sent.some((y) => y.at >= x.at && (y.scenario === s || (STOPS[y.scenario] || []).includes(s)))) out.push({ scenario: s, step: 0, next_at: at });
  }
  // キーワードで始まり、まだ1通目（3日後）が送られていない「入会特典クーポン」
  const kw = keywords.at(-1);
  if (kw != null) {
    const at = computeAt(kw, SCENARIOS['30'].start);
    const later = sent.some((y) => y.at > kw && (y.scenario === '30' || (STOPS[y.scenario] || []).includes('30')));
    if (at >= from - GRACE && !later && !out.some((o) => o.scenario === '30')) out.push({ scenario: '30', step: 0, next_at: at });
  }
  return out;
}
