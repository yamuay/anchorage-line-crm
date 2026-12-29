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
| 3 | 本番のアクセストークンの一時ファイル `%USERPROFILE%\line-richmenu.json`（中身は `{ "LINE_SOURCE_ACCESS_TOKEN": "…" }`）。**再発行はしない** | Ryota |
| 4 | 予行をしてよいという言葉 | Ryota |

PC の作業フォルダは、`main` の最新と同じ版にしてから始めます。先に `git fetch origin` をしてから、`git rev-parse HEAD` と `git rev-parse origin/main` が同じで、`git status --short` に何も出ないことを確かめます。`fetch` が失敗したら進みません。PowerShell での書き方は `docs/cutover-guide.md` の「Claude用：当日のコマンド」の先頭にあります。

## 2. プロラインから書き出す

12/19 に使ったスクリプトは残っていなかったので、記録から作り直しました（`scripts/export-proline.browser.js`）。自動テストは通っていますが、**実際のプロラインの画面ではまだ試していません（NOT RUN）**。予行がその確認を兼ねます。

1. Chrome で autosns.jp を開き、F12 →「Console」に `scripts/export-proline.browser.js` の中身をすべて貼り付ける
2. `await exportProline.probe()` … 1 人分だけ読み、項目の名前を出す。`profile_url`・`is_follow`・`message_template_id`・`reply_to`・`created_at` があることを確かめる。「総数とページ数」が出るかも控える（**履歴の総数が出ないときは、3 でできる `compare.json` の人をプロラインの画面と比べる**）
3. `await exportProline.run()` … 全員分を読む。途中で止まったら同じものをもう一度実行すると、続きから進む。**終わるまで、このタブを閉じたり更新したりしない**（読んだものは画面のメモリにだけある）。総件数やページ番号が合わない部屋は「失敗」に数え、最後に友だちの一覧を読み直して、増えた人の分も読む
4. 「問題」が空なら `exportProline.save()`。問題があると保存を止めるので、内容を Claude に伝える（`force` は使わない）
5. ダウンロードした `proline-export-日付-時刻.json` を、リポジトリのフォルダの直下に移す（`.gitignore` で除外済み）
6. **かかった分数を書く：＿＿＿ 分**（当日の手順 2 の見込みに使う）

新しい書き出しは、リッチ画像とカードの中身を最初から正しい形で残すので、12/19 に使った補足のファイル（`--objects`）は要らない見込みです。`import-proline.mjs` の件数の「中身が書き出されていないリッチ画像とカード」が 0 に近いことで確かめます。

## 3. 件数と SQL を作る（Claude）

`<書き出し>` は 2 のファイル、`<トークン>` は一時ファイル、`<止めた日時>` は予行では**書き出しを始めた日時**です。`"2027-01-04 09:10"` のように、日付も入れます（時刻だけだと、エラーで止まります）。

```
# 読み取りだけ：表示中のメニューと、友だちの照合
node scripts/link-menus.mjs --read <トークン> --out import-data/menus-rehearsal
node scripts/fetch-followers.mjs <書き出し> <トークン> import-data/followers-rehearsal

# 画面で編集したシナリオ（本番 D1 の読み取り。許可のあと）
node scripts/d1-check.mjs --save import-data/scenarios-rehearsal.json "SELECT id,data,enabled,rev FROM scenarios"

# 友だち・タグ・再開する人の SQL（書き込みなし）
node scripts/cutover.mjs <書き出し> --from "<止めた日時>" --until "<止めた日時>" --match import-data/followers-rehearsal/match.json --scenarios import-data/scenarios-rehearsal.json --menus import-data/menus-rehearsal/menus.json --out import-data/cutover-rehearsal

# 増えた履歴だけのファイル（書き込みなし。--upload はしない）
node scripts/import-proline.mjs <書き出し> --chunks import-data/chunks-rehearsal --prefix rehearsal --after import-data/chunks --match import-data/followers-rehearsal/match.json
#    「LINE の ID が変わった人」が出たら、当日の前に直しておく（人数と直し方を Ryota に伝える）

# 取れない画像の確認（取得できるかだけを調べ、書き込みなし）。出た「失敗した画像」のキーを控え、当日と比べる
node scripts/copy-chat-media.mjs import-data/chunks-rehearsal/media.json --bucket anchorage-line-media --check

# 2 回目（最後の差分）の練習：ブラウザで run({ fresh: true }) → save() のあと。書き込みなし
node scripts/link-menus.mjs --read <トークン> --out import-data/menus-rehearsal2
node scripts/fetch-followers.mjs <2回目の書き出し> <トークン> import-data/followers-rehearsal2
node scripts/cutover.mjs <2回目の書き出し> --from "<1回目と同じ日時>" --until "<1回目と同じ日時>" --match import-data/followers-rehearsal2/match.json --scenarios import-data/scenarios-rehearsal.json --menus import-data/menus-rehearsal2/menus.json --since import-data/cutover-rehearsal --out import-data/cutover-rehearsal2

# 最後の差分の履歴づくりも試す（書き込みなし。時間と、エラーが無いことを見る。1 回目で --accept-moved を使ったときは、ここにも付ける）
node scripts/import-proline.mjs <2回目の書き出し> --chunks import-data/chunks-rehearsal2 --prefix rehearsal2 --after import-data/chunks --after import-data/chunks-rehearsal --match import-data/followers-rehearsal2/match.json

# 確認の SQL が、この PC から動くか（本番 D1 の読み取り。許可のあと。まだ何も入れていないので「この回の印 0」が正しい）
node scripts/d1-check.mjs import-data/cutover-rehearsal/check.sql
node scripts/d1-check.mjs import-data/cutover-rehearsal2/check-last.sql
node scripts/d1-check.mjs import-data/cutover-rehearsal2/check-start.sql
node scripts/d1-check.mjs import-data/cutover-rehearsal2/tried.sql
node scripts/d1-check.mjs import-data/cutover-rehearsal2/moved.sql
node scripts/d1-check.mjs import-data/cutover-rehearsal2/state.sql
```

**予行で作った `cutover-rehearsal/` の SQL は、当日に使いません。** 当日の最新の書き出しから作り直します。

`check-last.sql`・`tried.sql`・`moved.sql`・`state.sql` は、予行ではまだ何も入れていないので、分かるのは**エラーなく動くことだけ**です。結果には「動いた」と書きます。中身の正しさは、作り物のデータのテスト（`npm test`）と手元の D1 で確かめたもので、本番のデータでは NOT RUN です。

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
- 「前の日の夕方から動きがあった人」は、止め始めた日の前の日の 17:30 から、ボタン・キーワード・メッセージなどがあった人の数です。当日は、この人たちを 1 人ずつ確かめてから配信を始めます（`docs/cutover-guide.md` の手順7）
- 予行でも、書き出しを2回して `--since` を試します。`最初の回のあとに増えた人と変わった人`・`今回の書き出しにいない人` の数が、当日に1人ずつ決める人数の目安になります。`履歴が1件も無い人` の数も見ます。**多ければ、当日の時間の見込みを Ryota と決め直します**（予行の書き出しにもいた人は、前からの友だちなので確かめなくてよい）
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

- 前日分：`--chunks import-data/chunks-0105 --prefix 20270105 --after import-data/chunks` で作り、画面と比べ、画像をコピーしてから（`copy-chat-media.mjs import-data/chunks-0105/media.json --bucket anchorage-line-media`）`--upload`
- 当日分：`--chunks import-data/chunks-0106 --prefix 20270106 --after import-data/chunks --after import-data/chunks-0105`（`--after` は 2 つ付けられます）
- 前日分と当日分が重なっても、同じ履歴は二重に入りません
- 当日は、配信を始める前に、`scripts/check-import.mjs` で、作ったファイルが全部登録され、全部入ったこと（判定「完了」）を確かめます。「待ち 0・失敗 0」だけでは、登録し忘れたファイルを見落とします
- 前に取り込んだ履歴が今回の書き出しに見つからないと、ファイルを作らずに止まり、件数を出します。**書き出しが途中で欠けていないかの確認を兼ねています。** できた `…-lost.json` の1件ずつについて、お客様やプロライン側で消されたものかを確かめて理由を書き、Ryota に伝えてから `--accept-lost <そのファイル>` を付けます。多いときは書き出しをやり直します
- **取り込む（`--upload`）のは、画面と比べて合っていたあとです。** 欠けたまま取り込むと、再開の位置がずれるおそれがあります
- プロラインが総件数を返さないときは、全部読めたかを数では確かめられません。`compare.json`（名前・件数・最初と最後の日時）に出た人だけ、**Ryota がこのファイルを開いて**、プロラインの画面と最初・最後の1通の日時を比べます。Claude は人数だけを見ます。1人でも違えば、書き出しを使わずに直します
  - 初めての部屋（前の履歴が無い人）は全員、前の分はある部屋は、履歴の多い3人と、最後の1通が新しい5人が出ます
  - 1 回に返す上限で切れているときは、いちばん多い件数の部屋がいくつもそろうので、保存が止まります。`exportProline.same()` を実行すると、その中の3人の名前・件数・最初と最後の日時がブラウザの中だけに出ます。Ryota が1人をトークの画面と比べ、全部あれば `exportProline.save({ sameCount: その件数 })` で保存します。足りなければ使いません

## 5. 予行の結果

| 確認 | 結果（PASS / FAIL / NOT RUN） |
|---|---|
| 書き出し（問題 0 件） | NOT RUN |
| 友だち・タグの突き合わせ | NOT RUN |
| 再開する人の突き合わせ | NOT RUN |
| 抜き取り 10 人以上 | NOT RUN |
| 当日の時間の見込み | NOT RUN |
| プロラインの古いメニューのタブと、質問のボタンの中身（`r=…` で始まらないこと。始まるものがあれば、CRM の別の答えになるので直す）。質問ごとに、答えとボタンの値の対応を控える | NOT RUN |
| 「会員登録完了」の 1 通目から 21 番の 1 通目までの時間（1 人分。1 時間後なら想定どおり。翌日の 18:00 なら、再開の計算を直す） | NOT RUN |

本番トークンの一時ファイルは、当日も使うので残します。切替が終わり、元に戻さないと決めたら消します。
