// リッチメニュー定義。画像と「URL/キーワード」の動作は、プロラインが作った既存メニューから
// scripts/setup-richmenus.mjs がコピーする。ここではキーと、既存メニューの見分け方、
// タブ切替ボタン（旧プロラインのpostback）の差し替え先だけを決める。
export const RICH_MENUS = {
  store_ohashi:   { match: { chatBarText: '▲アンカレッジ大橋メニュー▲' } },
  store_hakata:   { match: { chatBarText: '▲アンカレッジ博多メニュー▲' } },
  store_arae:     { match: { chatBarText: '▲アンカレッジ荒江メニュー▲' } },
  store_nagahama: { match: { chatBarText: '▲アンカレッジ長浜メニュー▲' } },
  // 見込み客（体験無料）: ホーム / 体験予約 / 店舗一覧 をタブで切替
  prospect_trial: { match: { chatBarText: '▲アンカレッジメニュー▲', hasText: '#無料体験クーポン' },
                    switches: { '267,0': 'trial_stores', '533,0': 'trial_reserve' } },
  trial_reserve:  { match: { chatBarText: '▲体験予約を表示▲', hasText: '#無料体験クーポン' },
                    switches: { '528,270': 'prospect_trial' } },
  trial_stores:   { match: { chatBarText: '▲店舗一覧を表示▲', hasText: '#無料体験クーポン' },
                    switches: { '528,270': 'prospect_trial' } },
  // 見込み客（入会特典）
  prospect_join:  { match: { chatBarText: '▲アンカレッジメニュー▲', hasText: '#入会特典クーポン' },
                    switches: { '267,0': 'join_stores', '533,0': 'join_reserve' } },
  join_reserve:   { match: { chatBarText: '▲体験予約を表示▲', hasText: '#入会特典クーポン' },
                    switches: { '528,270': 'prospect_join' } },
  join_stores:    { match: { chatBarText: '▲店舗一覧を表示▲', hasText: '#入会特典クーポン' },
                    switches: { '528,270': 'prospect_join' } },
};
// 何も登録されていない人の既定メニュー
export const DEFAULT_MENU = 'prospect_trial';
