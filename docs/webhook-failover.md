# Webhook の切り戻し手順（目安 15 分）

アンカレ・ステップに切り替えた後（2027-01-06 以降）、応答しない・配信が止まった・二重に届くなどの問題が出たときに、**本番の LINE の受け口をプロラインへ戻す**手順です。プロラインを解約するまで使えます（解約期限 2027-01-13）。管理画面の「設定」→「Webhookの切り戻し」からも辿れます。

- **担当**：オーナー（Ryota）。Cloudflare・LINE Developers・プロラインの管理画面にログインできる人。Claude がいなくてもできます（リッチメニューを戻す部分だけは Claude）
- **所要時間**：約 15 分（プロラインの「稼働中」への戻しは 45 通あり、さらに 30〜40 分の見込み。急がなくてよい）
- **事前に控えておくもの**：切り替え前の本番 Webhook URL（プロラインのもの）。切り替え当日の手順書（`docs/cutover-guide.md`）で控える

**順番が大切です。** アンカレ・ステップを止める前にプロラインを「稼働中」に戻すと、同じメッセージが二重に届きます。

## 手順

| 分 | やること | 確認 |
|---|---|---|
| 0〜3 | **アンカレ・ステップの配信を止める**（下の SQL の A） | エラーが出ない |
| 3〜6 | LINE Developers → 本番チャネル（@anchoragekick）→「Messaging API設定」→ Webhook URL を、控えておいたプロラインの URL に書き換え →「更新」→「検証」 | 「成功」と出る |
| 6〜9 | **もう一度 SQL の A を流し、B で確かめる**（Webhook を戻すまでの間に友だち追加した人などのシナリオが、新しく始まっていることがあるため） | B の `active`・`sending`・`scheduled` がすべて 0 |
| 9〜12 | 自分の LINE から本番アカウントに「こんにちは」を **1 通**送る | プロラインの自動返信「メッセージありがとうございます…」が届く |
| 12〜15 | Claude に「リッチメニューを元に戻して」と頼む | 自分の LINE のメニューが元のものになる |
| そのあと | プロラインで、切り替え時に「工事中」にしたメッセージを「稼働中」に戻し、「保存」を押す。**必ず最後に行う** | 稼働中の表示 |

### 止める SQL
Cloudflare の画面の「Storage & Databases → D1 → anchorage-line-crm → Console」に貼ります。

**A. 止める**（1 つずつ貼る。何度流してもよい）

```sql
UPDATE enrollments SET status='held' WHERE status='active';
```

```sql
UPDATE broadcasts SET status='paused' WHERE status='sending';
```

```sql
UPDATE broadcasts SET status='draft', send_at=NULL, nonce=NULL, track=NULL, total=0 WHERE status IN ('scheduled','preparing');
```

**B. 確かめる**（読むだけ）

```sql
SELECT (SELECT COUNT(*) FROM enrollments WHERE status='active') AS active,
       (SELECT COUNT(*) FROM broadcasts WHERE status IN ('sending','preparing')) AS sending,
       (SELECT COUNT(*) FROM broadcasts WHERE status='scheduled') AS scheduled,
       (SELECT COUNT(*) FROM scheduled_messages WHERE status='waiting') AS replies;
```

- `replies` は、スタッフが 1 人あてに予約した返信です。プロラインに同じものは無いので、**止めずにそのまま送られます**。送りたくないものは、管理画面のその人のページで取り消します
- **もう LINE へ送り始めたものは、取り消せません。** 流した瞬間に送信中だったものは、そのまま届くことがあります
- D1 の無料枠を使い切っているときは、SQL も失敗します（日本時間の朝 9 時に戻る）。そのときはアンカレ・ステップの配信も動かないので、先に Webhook を戻し、**9 時より前にプロラインを「稼働中」に戻さず**、9 時を過ぎたらすぐに A と B を行います

## 注意
- プロラインのメッセージを「稼働中」に戻すと、止まっていた人にそのメッセージが送られます。アンカレ・ステップから同じものを送った後だと二重に届くため、戻すかどうかは早めに決めます。
- LINE の Webhook はリダイレクトを追わないので、URL は `https://step.anchorage.asia/webhook`（または旧 `https://crm.anchorage.asia/webhook`）をそのまま指定します。
- 再びアンカレ・ステップに戻すときは、プロライン側を再び止め、Webhook URL を `https://step.anchorage.asia/webhook` にして「検証」します。止めておいた配信は、**プロラインに戻していた間に進んだ分とずれている**ので、そのまま再開せず、Claude に続きの位置を作り直してもらいます。

## 記録
切り戻しを行ったら、日時・理由・担当・確認結果（PASS / FAIL）をこのファイルの下に追記します。
