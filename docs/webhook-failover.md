# Webhook の切り戻し手順（目安 30 分）

アンカレ・ステップに切り替えた後（2027-01-06 以降）、応答しない・配信が止まった・二重に届くなどの問題が出たときに、**本番の LINE の受け口をプロラインへ戻す**手順です。プロラインを解約するまで使えます（解約期限 2027-01-13）。管理画面の「設定」→「Webhookの切り戻し」からも辿れます。

- **担当**：オーナー（Ryota）。LINE Developers とプロラインの管理画面にログインできる人
- **所要時間**：約 30 分
- **事前に控えておくもの**：切り替え前の本番 Webhook URL（プロラインのもの）。切り替え当日の手順書（`docs/cutover-guide.md`）で控える

## 手順

| 分 | やること | 確認 |
|---|---|---|
| 0〜3 | LINE Developers → 本番チャネル（@anchoragekick）→「Messaging API設定」→ Webhook URL を控えておいたプロラインのURLに書き換え →「更新」→「検証」 | 「成功」と出る |
| 3〜20 | 担当のClaudeに「アンカレ・ステップの送信を止めて」と依頼（`npx wrangler deploy --var SEND_STOP:1`。自動配信・一斉配信・画面からの返信・自動応答が、すべて送れなくなる）。すでに動いている処理が終わるまで **15 分待つ** | 管理画面で自分あてに返信し、「送信を止めています」と出る |
| 20〜27 | **止まったのを確かめてから**、プロラインで、切り替え時に「工事中」にしたシナリオのメッセージを「稼働中」に戻す（先に戻すと、両方から届くことがある） | 稼働中の表示 |
| 27〜30 | 自分のLINEから本番アカウントに「こんにちは」を **1 通**送る | プロラインの自動返信「メッセージありがとうございます…」が届く |

## 注意
- プロラインのメッセージを「稼働中」に戻すと、止まっていた人にそのメッセージが送られます。アンカレ・ステップから同じものを送った後だと二重に届くため、戻すかどうかは早めに決めます。
- LINE の Webhook はリダイレクトを追わないので、URL は `https://step.anchorage.asia/webhook`（または旧 `https://crm.anchorage.asia/webhook`）をそのまま指定します。
- 再びアンカレ・ステップに戻すときは、下の「アンカレ・ステップに戻すとき」の順に行います（送信を止めたまま Webhook だけ戻すと、自動応答が届きません）。
- 3〜27 分の間は、お客様のメッセージはプロラインに届きますが、プロラインのシナリオは止まったままです。この間に届いたものは、プロラインのトークで確かめて返します。
- 送信を止めている間に、`--var SEND_STOP:1` を付けずに deploy すると、送信が動き出します。

## アンカレ・ステップに戻すとき
止めている間に時刻を過ぎたものは、動かすとまとめて送られます。プロラインで対応したものが二重に届かないように、先に片づけます（データベースへの書き込みは、流す前に持ち主に確認）。
1. プロライン側のシナリオを再び止める
2. 結果を確認中の返信を、送り直さない状態にする（送る内容と再送キーは消えない。相手には、届いたか確かめる）
   `npx wrangler d1 execute anchorage-line-crm --remote --command "SELECT id, user_id, text FROM scheduled_messages WHERE status='sending' ORDER BY id"`
   `npx wrangler d1 execute anchorage-line-crm --remote --command "UPDATE scheduled_messages SET status='unknown', error='届いたか確認できていません（手で止めました）' WHERE status='sending'"`
3. 送信待ちの返信を確かめ、要らないものを友だちの画面で取り消す
   `npx wrangler d1 execute anchorage-line-crm --remote --command "SELECT id, user_id, send_at, text FROM scheduled_messages WHERE status='waiting' ORDER BY send_at"`
4. 途中の一斉配信・予約した一斉配信を確かめ、要らないものを「一斉配信」の画面で中止・取り消す
5. プロラインで送ったシナリオを、「シナリオ」の画面で停止する
6. `npm run deploy`（`SEND_STOP` が外れて、送信が動き出す）
7. Webhook URL を `https://step.anchorage.asia/webhook` にして「検証」し、自分のLINEから 1 通送って、自動返信が届くことを確かめる

## 記録
切り戻しを行ったら、日時・理由・担当・確認結果（PASS / FAIL）をこのファイルの下に追記します。
