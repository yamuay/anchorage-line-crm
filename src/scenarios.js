// ステップ配信シナリオの読み込み。組み込みの内容（src/config）に、画面で編集した内容（D1）を重ねる
import { SCENARIOS as BASE } from './config/content.js';
import { SCENARIO_44 } from './config/scenario44.js';

export const SCENARIOS = { ...BASE, '44': SCENARIO_44 };
export const isBuiltin = (id) => Object.hasOwn(SCENARIOS, id);
// base は「組み込みの何通目か」。並べ替えた後でも、組み込みの位置と対応づけられるように残す
const builtin = (id) => ({ ...SCENARIOS[id], steps: SCENARIOS[id].steps.map((s, i) => ({ ...s, base: i })) });

export function mergeScenarios(rows = []) {
  const out = Object.fromEntries(Object.keys(SCENARIOS).map((id) => [id, { ...builtin(id), enabled: true, edited: false, rev: '' }]));
  for (const r of rows) {
    if (!r.data && !isBuiltin(r.id)) continue;
    out[r.id] = { ...(r.data ? JSON.parse(r.data) : builtin(r.id)), enabled: !!r.enabled, edited: !!r.data, rev: r.rev };
  }
  return out;
}
export async function loadScenarios(db) {
  let rows = [];
  // 表を作る前にデプロイしても、組み込みの内容で配信を続ける
  try { rows = (await db.prepare('SELECT id, data, enabled, rev FROM scenarios').all()).results; } catch (e) { if (!/no such table/i.test(e.message)) throw e; }
  return mergeScenarios(rows);
}

// 通の増減・並べ替えの前後で「次に送る位置」を対応づける。
// origins: 新しい各通が、元の何通目だったか（新しく足した通は null）。戻り値 map[元の位置] = 新しい位置
// 消した通を待っていた人は、その後ろで残っている通へ。全通を送り終えた人（位置＝通数）は、送り終えた扱いのまま
export function remapSteps(origins, oldCount) {
  const map = [];
  for (let i = 0; i < oldCount; i++) {
    let at = -1;
    for (let k = i; k < oldCount && at < 0; k++) at = origins.indexOf(k);
    map.push(at < 0 ? origins.length : at);
  }
  return [...map, origins.length];
}
