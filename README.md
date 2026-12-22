# アンカレ・ステップ（アンカレッジのLINE配信・顧客管理。プロラインフリーの置き換え）

> **スタッフ向けの正しいURLは https://step.anchorage.asia/admin です。**
> 旧URL https://crm.anchorage.asia は step へ自動で転送されます（301。パスとクエリはそのまま）。LINE の Webhook だけは旧URLでも受け付けます。
> ログイン画面の表示（Basic 認証の realm）は `ANCHORAGE STEP` です。ユーザー名にログインID（オーナーは任意）、パスワードを入れます。

Cloudflare Workers + D1 で動く、LINE公式アカウント @anchoragekick 用のCRMです。
プロラインで「いま稼働している運用」だけを移しています（内容は `src/config/` を参照）。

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
Workers・D1 とも無料枠に収まる想定（友だち約2,800人、配信は月数千通）。LINEの通数はこれまで通りLINE公式アカウントのプランで消費します。

## ファイル
| パス | 内容 |
|---|---|
| `src/config/content.js` | シナリオ・ボタン応答・キーワード・クーポンの文面と動作 |
| `src/config/scenario44.js` | 過去動画シェア（19通） |
| `src/config/richmenus.js` | リッチメニューのキーとタブ切替先 |
| `src/engine.js` | ステップ配信・アクションの処理 |
| `src/admin.js` | 管理画面 |
| `scripts/` | リッチメニューのコピー、既定メニュー切替、画像/動画のコピー |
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
3. `migrations/` のうち、まだ流していないものを番号の順に流す（ALTER を含むものは1回だけ。最新は `0012_reply_media.sql`）。そのあと `npm run deploy` → 表示された `https://anchorage-line-crm.xxxx.workers.dev` を控える
4. リッチメニューをコピー
   ```
   LINE_CHANNEL_ACCESS_TOKEN=... node scripts/setup-richmenus.mjs > richmenus.sql
   npx wrangler d1 execute anchorage-line-crm --remote --file=richmenus.sql
   ```
5. LINE Developers の Webhook URL を `https://…workers.dev/webhook` にして「Webhookの利用」をオン
6. 管理画面の「画像・動画」で「プロラインからまとめてコピー」を押す（R2バケット `anchorage-line-media` は作成済み。プロライン解約前に必ず実行）

### 1人あての返信・予約送信（STEP-012、migration 0012）を反映する・戻すとき
- **反映**：**必ず先に** `npx wrangler d1 execute anchorage-line-crm --remote --file=migrations/0012_reply_media.sql` を1回だけ流し、それから `npm run deploy`。逆にすると、1人あての返信と予約送信が失敗します。定期実行が2つになります（1つ目はステップ配信・一斉配信、2つ目は返信と予約。無料プランはアカウント全体で5つまで）。deploy の前に、アカウント全体の定期実行に1つ空きがあることを確かめます。deploy のあと、Cloudflare の画面の Triggers に2つ出ていて、どちらも1回ずつ成功したことを確かめます（切り替わるまで最大15分かかり、その間は予約が遅れることがあります）。
- **前の版に戻す**：増えた列はそのままで動きますが、前の版は添付と「送信中」の行を扱えません（添付のある予約は本文だけが届くか、何も送らずに「送信済み」になります）。次の順で戻します。
  1. 新しい受け付けと、新しく送り始めることを、データベースで止める。もう送り始めたものは最後まで進む（この間、画面の「返信する」は受け付けません。前の版に戻ると、また使えます）
     `npx wrangler d1 execute anchorage-line-crm --remote --command "CREATE TRIGGER stop_reply BEFORE INSERT ON scheduled_messages WHEN NEW.retry_key IS NOT NULL BEGIN SELECT RAISE(ABORT, 'stopped'); END"`
     `npx wrangler d1 execute anchorage-line-crm --remote --command "CREATE TRIGGER stop_send BEFORE UPDATE ON scheduled_messages WHEN OLD.status='waiting' AND NEW.claim IS NOT NULL BEGIN SELECT RAISE(ABORT, 'stopped'); END"`
  2. 残りを確かめる
     `npx wrangler d1 execute anchorage-line-crm --remote --command "SELECT id, user_id, status, send_at, text FROM scheduled_messages WHERE status='sending' OR (status='waiting' AND media IS NOT NULL) ORDER BY id"`
     - `waiting`（添付のある予約）は、友だちの画面で取り消す。画面に出ないときは、番号を入れて
       `npx wrangler d1 execute anchorage-line-crm --remote --command "UPDATE scheduled_messages SET status='cancelled' WHERE id=番号 AND status='waiting'"`
     - `sending`（結果を確認中）は、急がなければ、返信だけの定期実行が確かめ終わるのを待つ（ふつうは数十分）。待てないときや、返信のしくみが壊れているときは、残したまま次へ進む
  3. 返信だけの定期実行を外す。**この版のまま** `npx wrangler deploy --triggers "*/5 * * * *"` を流し、Cloudflare の画面の Triggers から `1-59/5 * * * *` が消えたことを確かめ、さらに15分待つ（前の版がこの回を受けると、ステップ配信や一斉配信も動かすため。本文だけの予約は、4 と 5 が終わるまで待つ）
  4. まだ `sending` が残っていれば、送り直さない状態にする。送る内容と再送キーは消えない。届いたか分からないので、2 の一覧の相手に確かめる
     `npx wrangler d1 execute anchorage-line-crm --remote --command "UPDATE scheduled_messages SET status='unknown', error='届いたか確認できていません（手で止めました）' WHERE status='sending'"`
  5. 前の版を deploy する（本文だけの予約は、前の版が時刻どおりに送る。1 のトリガーは前の版の動きを止めない）
  6. もう一度この版を出すときは、先に `DROP TRIGGER stop_reply` と `DROP TRIGGER stop_send` を同じ方法で流す
  - どれも本番のデータベースへの書き込みなので、流す前に持ち主に確認する。データベースに書き込めないときは、前の版に戻しても直らないので、先に Cloudflare の状態を確かめる

## テスト用アカウントでの検証（ステップ3）
Webhookは1チャネルに1つなので、本番と並行運用はできません。テスト用のLINE公式アカウントを作り、そのチャネルの値で2〜5を行います。
リッチメニューはテスト用トークンを `LINE_CHANNEL_ACCESS_TOKEN`、本番のトークンを `LINE_SOURCE_ACCESS_TOKEN` に入れて手順4を実行すると、本番のメニューをテスト用にコピーできます。

## 注意
- プロラインの絵文字（(moon grin) など）は近いUnicode絵文字に置き換えています（`src/emoji.js`）
- 新規会員フォロー4通目のアンケートフォーム誘導は、フォームを移さないため外しています
- 入会申込QRは新しいURLになるため、店舗の掲示物の差し替えが必要です

## 変更履歴の管理
- 非公開リポジトリ：https://github.com/yamuay/anchorage-line-crm （ブランチ `main`）
- 変更は作業ブランチで行い、テスト（`npm test`）に通してから PR にします。`main` には PR のマージでだけ入れます（2026-12-20 から）。
- トークン、パスワード、お客様の情報、プロラインの書き出しデータはコミットしません（`.gitignore` で除外）。
- データベースの中身と画像・動画はCloudflareにあり、このリポジトリには入りません。

## 開発の進め方（AI のレビュー体制）
anchorage-smash-studio と同じ体制です（2026-12-20 導入）。くわしくは `CLAUDE.md`・`AGENTS.md`・`docs/MERGE_PROCEDURE.md`。
- **Claude** が作業ブランチで実装し、PR を出し、CI の成功と、先頭のバージョンへの Codex の PASS を確かめてからマージする（2026-12-21 から）。Claude の権限を広げる PR（`.claude/`・`scripts/run-*.ps1`・`guard_config.json` を変えて、Claude ができることを増やす・止める範囲を狭める変更）は、マージの前に持ち主の明示の言葉をもらう（`docs/MERGE_PROCEDURE.md`「持ち主の確認が要る PR」）。`main` への直接 push と本番への反映はしない。`main` への push と決まった形以外のマージは `.claude/hooks/guard.py` が止め、deploy・本番 D1・secret・本番 LINE を触るスクリプトは `.claude/settings.json` の ask で毎回たずねる。どちらも「うっかり」を止める柵なので、`main` のブランチ保護（GitHub の設定）を重ねる。
- **Codex** が差分を読み取り専用でレビューする。PC では `/team-cycle <作業ID>`（`scripts/run-codex-review.ps1`）、クラウドでは PR に `@codex review` とコメント。
- **Grok** は大きな企画のときだけ、伏せた要約（コード・お客様の情報なし）を批評する（`/concept-brief` → `scripts/run-grok-critique.ps1`）。
- **Ryota** が範囲、本番への反映、LINE での受け入れ、Claude の権限を広げる変更を決める。
