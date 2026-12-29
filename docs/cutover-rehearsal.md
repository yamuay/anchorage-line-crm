# 切替の予行（SQL を作るところまで。本番には流さない）

切替の当日（1/6）と同じデータの流れを、**D1 に書き込む手前まで**やってみる手順です。1/4〜1/5 に行います。

- **書き込みはしません。** `cutover.mjs` は通信もしないで、SQL のファイルと件数だけを作ります
- 本番の LINE に触るのは、友だちの ID・名前・表示中のメニューの**読み取りだけ**です。それでも本番のトークンを使うので、Ryota の許可のあとに行います
- 書き出しと `import-data/` には、お客様の情報が入ります。中身は開かず、画面に出る件数だけを使います

## 1. 必要なもの

| # | もの | 担当 |
|---|---|---|
| 1 | 履歴の取り込みの完了（`docs/cutover-guide.md`「履歴の取り込みの完了の判定」） | Claude |
| 2 | Chrome でプロラインにログインした状態 | Ryota |
| 3 | 本番のアクセストークンの一時ファイル `C:\Users\aston\line-richmenu.json`（中身は `{ "LINE_SOURCE_ACCESS_TOKEN": "…" }`）。**再発行はしない** | Ryota |
| 4 | 予行をしてよいという言葉 | Ryota |

PC の作業フォルダは、`main` の最新と同じ版にしてから始めます（`git status` と `git log -1` で確かめる）。

## 2. プロラインから書き出す

12/19 に使ったスクリプトは残っていなかったので、記録から作り直しました（`scripts/export-proline.browser.js`）。自動テストは通っていますが、**実際のプロラインの画面ではまだ試していません（NOT RUN）**。予行がその確認を兼ねます。

1. Chrome で autosns.jp を開き、F12 →「Console」に `scripts/export-proline.browser.js` の中身をすべて貼り付ける
2. `await exportProline.probe()` … 1 人分だけ読み、項目の名前を出す。`profile_url`・`is_follow`・`message_template_id`・`reply_to`・`created_at` があることを確かめる
3. `await exportProline.run()` … 全員分を読む。途中で止まったら同じものをもう一度実行すると、続きから進む
4. 「問題」が空なら `exportProline.save()`。問題があると保存を止めるので、内容を Claude に伝える（`force` は使わない）
5. ダウンロードした `proline-export-日付.json` を、リポジトリのフォルダの直下に移す（`.gitignore` で除外済み）
6. **かかった分数を書く：＿＿＿ 分**（当日の手順 2 の見込みに使う）

新しい書き出しは、リッチ画像とカードの中身を最初から正しい形で残すので、12/19 に使った補足のファイル（`--objects`）は要らない見込みです。`import-proline.mjs` の件数の「中身が書き出されていないリッチ画像とカード」が 0 に近いことで確かめます。

## 3. 件数と SQL を作る（Claude）

`<書き出し>` は 2 のファイル、`<トークン>` は一時ファイル、`<止めた時刻>` は予行では**書き出しを始めた時刻**です。

```
# 読み取りだけ：表示中のメニューと、友だちの照合
node scripts/link-menus.mjs --read <トークン> --out import-data/menus-rehearsal
node scripts/fetch-followers.mjs <書き出し> <トークン> import-data/followers-rehearsal

# 画面で編集したシナリオ（本番 D1 の読み取り。許可のあと）
npx wrangler d1 execute anchorage-line-crm --remote --json --command "SELECT id,data,enabled,rev FROM scenarios" > import-data/scenarios-rehearsal.json

# 友だち・タグ・再開する人の SQL（書き込みなし）
node scripts/cutover.mjs <書き出し> --until "<止めた時刻>" --match import-data/followers-rehearsal/match.json --scenarios import-data/scenarios-rehearsal.json --menus import-data/menus-rehearsal/menus.json --out import-data/cutover-rehearsal

# 増えた履歴だけのファイル（書き込みなし。--upload はしない）
node scripts/import-proline.mjs <書き出し> --chunks import-data/chunks-rehearsal --prefix rehearsal --after import-data/chunks --match import-data/followers-rehearsal/match.json
```

**予行で作った `cutover-rehearsal/` の SQL は、当日に使いません。** 当日の最新の書き出しから作り直します。

## 4. 突き合わせの表

「プロライン」は画面の表示、「CRM」は 3 で出た件数です。

### 友だちとタグ

| 項目 | プロライン | CRM の出力の項目 | CRM | 差の理由 |
|---|---|---|---|---|
| 友だち（送信可能） | 参考 1,221（12/29） | 友だち → 送信可能 | | 名前で決められない 2 人ほどは少なくなる |
| ブロック中 | 参考 1,003（12/19） | 友だち → ブロック中 | | LINE の ID が無い 110 人ほどは入らない |
| メンバー | | 友だち → メンバー | | |
| 店舗が未決定のメンバー | — | 店舗が未決定のメンバー | | 0 でなければ Ryota が店舗を決める |
| メニュー別の人数 | — | メニュー | | 「未決定」が多ければ止まって調べる |

LINE 公式の友だち数（2,815）とは合いません。プロラインに登録の無い人が含まれるためです。

### 配信の途中の人（保留で入れる人）

プロラインの各シナリオの「進行中」と「足止め」の人数と比べます。12/19 の時点では、合わせて 70 人でした。

| シナリオ | 進行中 | 足止め | CRM「再開するシナリオ」 | 判断 |
|---|---|---|---|---|
| 53 体験無料クーポン発行 | | | | |
| 30 入会特典クーポン発行 | | | | |
| 44 過去動画シェア | | | | |
| 17 既存会員フォローアップ | | | | |
| 21 新規会員フォローアップ | | | | |
| 33 見込み客の掘り起こし | | | | |
| 1・4・25・26 | | | | |
| 35〜42 会員登録・完了 | | | | |
| **合計（人）** | | | 「再開する人」 | |

- 1 人が 2 つのシナリオの途中のことがあるので、シナリオ別の合計は人数より多くなります
- 「足止め」のうち、次の送信予定を過ぎて 30 分以上たっている人は、止まっていると見なして再開しません
- 「IDがなく再開できない人」が 0 でないときは、人数を Ryota に伝えます
- 差が、上の理由で説明できないときは、**当日に進まず原因を調べます**

### 抜き取りの確認（10 人以上）

店舗のメンバーを各店 2 人、見込み客 1 人、配信の途中の人 2 人の、合わせて 11 人を選びます。Ryota がプロラインの画面を見て、Claude が作った SQL と、店舗・会員・タグ・次に届く通が同じか比べます。
**名前と LINE の ID は、この文書にも PR にも書かず、合った人数だけを書きます。**

| 選んだ人数 | すべて合った人数 | 違った項目 |
|---|---|---|
| | | |

### 増えた履歴

| 項目 | 値 |
|---|---|
| 増えた履歴の件数 | |
| ファイル数 | |
| 取り込みにかかる時間の目安（ファイル数 × 5 分。見送りがあるともっとかかる） | |

目安が、当日の手順 2 の 60 分から**書き出し・照合・テストデータの削除の時間を引いた残り**に収まらないときは、前日の 1/5 に一度取り込みます（本番への書き込みなので、Ryota の許可のあと）。

- 前日分：`--chunks import-data/chunks-0105 --prefix 20270105 --after import-data/chunks` で作って `--upload`
- 当日分：`--chunks import-data/chunks-0106 --prefix 20270106 --after import-data/chunks --after import-data/chunks-0105`（`--after` は 2 つ付けられます）
- 前日分と当日分が重なっても、同じ履歴は二重に入りません
- 当日は、配信を始める前に、取り込みの「待ち」と「失敗」が 0 であることを確かめます

## 5. 予行の結果

| 確認 | 結果（PASS / FAIL / NOT RUN） |
|---|---|
| 書き出し（問題 0 件） | NOT RUN |
| 友だち・タグの突き合わせ | NOT RUN |
| 再開する人の突き合わせ | NOT RUN |
| 抜き取り 10 人以上 | NOT RUN |
| 当日の時間の見込み | NOT RUN |

終わったら、本番トークンの一時ファイルを消します（当日にもう一度作ります）。
