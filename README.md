# アンカレ・ステップ（アンカレッジのLINE配信・顧客管理。プロラインフリーの置き換え）

> **スタッフ向けの正しいURLは https://step.anchorage.asia/admin です。**
> 旧URL https://crm.anchorage.asia は step へ自動で転送されます（301。パスとクエリはそのまま）。LINE の Webhook だけは旧URLでも受け付けます。
> ログイン画面の表示（Basic 認証の realm）は `ANCHORAGE STEP` です。ユーザー名にログインID（オーナーは任意）、パスワードを入れます。

Cloudflare Workers + D1 で動く、LINE公式アカウント @anchoragekick 用のCRMです。
プロラインで「いま稼働している運用」だけを移しています（内容は `src/config/` を参照）。

## プロライン解約ゲート
2027-01-06（水）午前に本番の Webhook を切り替え、**次の 6 つがすべて PASS になってから**、Ryota がプロラインを解約します（期限 2027-01-13。次の請求は 1/14）。手順は `docs/cutover-guide.md` の 4。

| # | 条件 | 確かめ方 | 結果 |
|---|---|---|---|
| 1 | トーク履歴のインポートが完了している | `docs/cutover-guide.md`「履歴の取り込みの完了の判定」（456 / 456、227,798 件、失敗 0） | 12/19 の書き出しの分：**PASS**（2026-12-30 12:30、本番 D1 の読み取り。456 / 456、待ち 0・失敗 0、合計・入った件数・トークの履歴がどれも 227,798。最後のファイルは 11:10）<br>そのあとに増えた分：NOT RUN（切替の当日に入れ、`check-import.mjs` の「完了」で確かめる）<br>**両方が PASS で、この条件が PASS** |
| 2 | 切替のドライラン、または当日の手順 2 で、友だち・タグ・held の登録（配信途中の人）を抜き取りで照合した（10 件以上） | `docs/cutover-rehearsal.md` の 4 | NOT RUN |
| 3 | 画像・動画の「プロラインからコピー」が完了している | 管理画面「画像・動画」。トーク内の画像は、取得できないものを除いてすべて | NOT RUN |
| 4 | Webhook を切り替え、本番アカウントで検証の 1 通が届いた | `docs/cutover-guide.md` の 2 の手順 5・6 | NOT RUN |
| 5 | Ryota が `docs/webhook-failover.md` を読み、15 分で戻せる | Ryota が判断する | NOT RUN |
| 6 | 店舗の入会 QR が `https://step.anchorage.asia/j/{店舗}` になっている（掲示の差し替えは Ryota） | `docs/legacy-line-urls.md` | NOT RUN |

結果は、確かめた日付と証拠を添えて、この表を書き換えます。

### 切替の文書
| 文書 | 使うとき |
|---|---|
| `docs/cutover-guide.md` | 準備・当日・確認・解約の手順（本体） |
| `docs/cutover-rehearsal.md` | 1/4〜1/5 の予行と、件数の照合 |
| `docs/acceptance-test-line.md` | テスト用 LINE での確認（印刷用） |
| `docs/webhook-failover.md` | 問題が出たときに 15 分で戻す（「配信をすべて止める」の使い方） |
| `docs/legacy-line-urls.md` | 古い友だち追加 URL の一覧と、正しい URL |
| `docs/deploy-step-014.md` | 返信の添付（反映ずみ）の記録と止め方 |
| `docs/pre-cutover-audit-2026-12-29.md` | 切替前の監査 |
| `docs/cloudflare-operations.md` | Cloudflare の上限・secret・D1・定期実行・困ったとき |
| `docs/roadmap-post-cutover.md` | 切替のあとの計画 |

## できること
- 友だち追加・ブロック・ブロック解除の記録、タグ、店舗、会員状態
- ステップ配信（シナリオ14本、待ち時間・配信時刻・次シナリオへの自動移動）
- ボタン応答（会員か／最後に来た時期／通っている店舗／近い店舗）
- リッチメニュー（店舗別4枚＋見込み客用タブ切替6枚）
- キーワード応答（#無料体験クーポン、#入会特典クーポン、#物販料金表、#問い合わせ、入会申込）
- クーポンページ（期限表示・スタッフが使用済みにするボタン）
- 管理画面 `/admin`：友だち検索、**入会完了ボタン（店舗別）**、シナリオ登録・停止、タグ、メニュー切替、個別メッセージ、一斉配信、入会QR用URL
- 入会申込QR：`/j/ohashi` `/j/hakata` `/j/arae` `/j/nagahama`
- シナリオ編集 `/admin/scenarios`：文面・画像・待ち時間（秒・分・時間・日後の時刻）・並べ替え・通知なし・次のシナリオ、複製、停止、1通ずつのテスト送信（変更はオーナーのみ）。編集した分だけD1の `scenarios` に保存し、それ以外は `src/config` の内容で配信
- 一斉配信：吹き出し5つまで、画像・動画、下書き、テスト送信、予約、条件指定（タグ・店舗・区分・追加日）、URLのクリック計測
- 未返信一覧、1人あての返信・予約送信（画像・動画を4つまで添付）、返信の定型文、キーワード応答の追加と部分一致
- 月別の集計、今月の通数の残り、スタッフごとのログイン（オーナー／スタッフ）
- 参考にした機能と、取り込まなかった理由：`docs/features-from-line-harness.md`

## 費用
Workers・D1 とも無料枠に収まる想定（友だち約2,800人、配信は月数千通）。上限と、超えたときの動きは `docs/cloudflare-operations.md`。LINEの通数はこれまで通りLINE公式アカウントのプランで消費します。

## ファイル
| パス | 内容 |
|---|---|
| `src/config/content.js` | シナリオ・ボタン応答・キーワード・クーポンの文面と動作 |
| `src/config/scenario44.js` | 過去動画シェア（19通） |
| `src/config/richmenus.js` | リッチメニューのキーとタブ切替先 |
| `src/engine.js` | ステップ配信・アクションの処理 |
| `src/admin.js` | 管理画面 |
| `scripts/` | リッチメニューのコピー、既定メニュー切替、画像/動画のコピー、プロラインの書き出し（`export-proline.browser.js`）、切替用の SQL の作成（`cutover.mjs`）、取り込みの照合（`check-import.mjs`） |
| `test/` | 自動テスト（`npm test`） |

## セットアップ手順
作成済み：D1データベース `anchorage-line-crm`（テーブル作成済み、IDは wrangler.toml に記入済み）、R2バケット `anchorage-line-media`

1. パソコンで `npm install` → `npx wrangler login`
2. 秘密情報を登録（LINE Developers の Messaging API チャネルの値）
   ```
   npx wrangler secret put LINE_CHANNEL_SECRET
   npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
   npx wrangler secret put ADMIN_PASSWORD
   ```
3. 新しい `migrations/` のうち、まだ流していないものを先に流す（1つずつ `npx wrangler d1 execute anchorage-line-crm --remote --file=migrations/…`。**切替（1/6）のあとは `--file` を使わない**。`docs/cloudflare-operations.md` の 4）。それから `npm run deploy`
4. リッチメニューをコピー
   ```
   LINE_CHANNEL_ACCESS_TOKEN=... node scripts/setup-richmenus.mjs > richmenus.sql
   # 切替（1/6）のあとは、--file を使わない（docs/cloudflare-operations.md の 4）
   npx wrangler d1 execute anchorage-line-crm --remote --file=richmenus.sql
   ```
5. LINE Developers（**テスト用のチャネル**。本番は 2027-01-06 の朝まで変えない）の Webhook URL を `https://step.anchorage.asia/webhook` にして「Webhookの利用」をオン
6. 管理画面の「画像・動画」で「プロラインからまとめてコピー」を押す（R2バケット `anchorage-line-media` は作成済み。プロライン解約前に必ず実行）

### 返信・予約送信の添付（STEP-014、migration 0012）を反映する・止めるとき
どちらも本番への操作なので、流す前に持ち主に確認します。
- **反映**
  1. `npx wrangler d1 execute anchorage-line-crm --remote --file=migrations/0012_reply_media.sql` を1回だけ流す
  2. 次で `media` と `flags` の2行が出ることを確かめる（流せたか分からないときも、これで確かめる。SQL がエラーになったときは、結果が分からないので、もう一度確かめる。`media` が出ないと確かめられたときだけ、1 をもう一度流す）
     `npx wrangler d1 execute anchorage-line-crm --remote --command "SELECT name FROM pragma_table_info('scheduled_messages') WHERE name='media' UNION ALL SELECT name FROM sqlite_master WHERE type='table' AND name='flags'"`
  3. `npm run deploy`。添付はまだ止まっている（友だちの画面に「画像・動画の添付は、いま止めています」と出る）
  4. Cloudflare の画面の Deployments で、この版だけが 100% で動いているのを確かめ、**そこから20分待つ**（前の版の定期実行は1回最大15分動く。前の版が添付のある予約を取ると、添付が落ちるため）
  5. 使えるようにする（deploy は要らない。すぐに効く）
     `npx wrangler d1 execute anchorage-line-crm --remote --command "INSERT INTO flags (name,value) VALUES ('reply_media','on') ON CONFLICT(name) DO UPDATE SET value='on'"`
- **添付に問題が出たとき**：次で止める。すぐに効き、この版以降ならどの版で動いていても、あとで deploy しても、止まったまま。友だちの画面に「いま止めています」と出るのを確かめる
  `npx wrangler d1 execute anchorage-line-crm --remote --command "INSERT INTO flags (name,value) VALUES ('reply_media','off') ON CONFLICT(name) DO UPDATE SET value='off'"`
  - 止まるのは、端末から選ぶ新しい添付だけ。本文の返信と予約、画像の URL 指定は使える。止める直前に「返信する」が押されていたものは、そのまま送る・予約することがある
  - 予約ずみの添付は、そのまま時刻に送る。取り消しや手での送り直しは要らない。直した版を deploy し、確かめてから、反映の 5 で使えるようにする
- **この版より前には戻さない**：前の版は予約の添付を扱えない（本文だけが届くか、何も届かずに「送信済み」になる）。一度でも使えるようにしたら、前の版には戻さず、この版を直して出す。まだ一度も使えるようにしていない間（反映の 4 まで）は、添付のある予約が無いので、前の版に戻してよい（足した列と表はそのままでよい）

## テスト用アカウントでの検証（ステップ3）
Webhookは1チャネルに1つなので、本番と並行運用はできません。テスト用のLINE公式アカウントを作り、そのチャネルの値で2〜5を行います。
リッチメニューはテスト用トークンを `LINE_CHANNEL_ACCESS_TOKEN`、本番のトークンを `LINE_SOURCE_ACCESS_TOKEN` に入れて手順4を実行すると、本番のメニューをテスト用にコピーできます。

## 注意
- プロラインの絵文字（(moon grin) など）は近いUnicode絵文字に置き換えています（`src/emoji.js`）
- 新規会員フォロー4通目のアンケートフォーム誘導は、フォームを移さないため外しています
- 入会申込QRは新しいURLになるため、店舗の掲示物の差し替えが必要です

## 変更履歴の管理
- 公開リポジトリ（秘密情報とお客様の情報は入れない）：https://github.com/yamuay/anchorage-line-crm （ブランチ `main`）
- 変更は作業ブランチで行い、テスト（`npm test`）に通してから PR にします。`main` には PR のマージでだけ入れます（2026-12-20 から）。
- トークン、パスワード、お客様の情報、プロラインの書き出しデータはコミットしません（`.gitignore` で除外）。
- データベースの中身と画像・動画はCloudflareにあり、このリポジトリには入りません。

## 開発の進め方（AI のレビュー体制）
anchorage-smash-studio と同じ体制です（2026-12-20 導入）。くわしくは `CLAUDE.md`・`AGENTS.md`・`docs/MERGE_PROCEDURE.md`。
- **Claude** が作業ブランチで実装し、PR を出し、CI の成功と、先頭のバージョンへの Codex の PASS を確かめてからマージする（2026-12-21 から）。Claude の権限を広げる PR（`.claude/`・`scripts/run-*.ps1`・`guard_config.json` を変えて、Claude ができることを増やす・止める範囲を狭める変更）は、マージの前に持ち主の明示の言葉をもらう（`docs/MERGE_PROCEDURE.md`「持ち主の確認が要る PR」）。`main` への直接 push と本番への反映はしない。`main` への push と決まった形以外のマージは `.claude/hooks/guard.py` が止め、deploy・本番 D1・secret・本番 LINE を触るスクリプトは `.claude/settings.json` の ask で毎回たずねる。どちらも「うっかり」を止める柵なので、`main` のブランチ保護（GitHub の設定）を重ねる。
- **Codex** が差分を読み取り専用でレビューする。PC では `/team-cycle <作業ID>`（`scripts/run-codex-review.ps1`）、クラウドでは PR に `@codex review` とコメント。
- **Grok** は大きな企画のときだけ、伏せた要約（コード・お客様の情報なし）を批評する（`/concept-brief` → `scripts/run-grok-critique.ps1`）。
- **Ryota** が範囲、本番への反映、LINE での受け入れ、Claude の権限を広げる変更を決める。
