# progress — セッションの記録

> セッションが切れても続きから進められるように、1 つの作業ごとに追記する（新しいものを上に）。
> 受け入れフラグ（`feature_list.json` の `passes`）は、人が確かめたあとにだけ、人が立てる。

## DOC-002 履歴の取り込みの完了と、運用の文書の直し — Claude 2026-12-29〜30

> ブランチ `doc-002-import-gate`（PR 32 のマージ `a0bc803` の上）。文書だけ。

- **PR 32 のマージ**: `7a15b42` を `a0bc803` でマージ（Codex OPS-003-A10 PASS、10/10、パッチ SHA-256 `24c6c28955c822dcbed1f6daddb6bb6e78c996d0e782b694db7d582ad812969e`）。残った P2 の 2 件は、ここで直した。要約は `review_feedback/OPS-003_A10_summary.md`
- **停止のスイッチ（本番の管理画面）**: Ryota 2026-12-29「実行しました」。操作の記録に、停止 17:44:27・再開 17:44:33 が残り、今は「動いています」（`flags` の `delivery` は `go`）。17:26 の反映のあとのエラーの記録は 0 件。停止中に配信が止まることは、本番では試していない（自動テストと手元の確認だけ）
- **履歴の取り込みの完了（解約ゲート 1 のうち、12/19 の書き出しの分）**: **PASS**。2026-12-30 12:30 に本番 D1 を読んで確かめた。456 / 456、待ち 0・失敗 0、入った件数の記録が無いファイル 0・予定と違うファイル 0、合計・入った件数・トークの履歴がどれも 227,798。最後のファイルは 11:10。12/19 の書き出しよりあとに増えた分は、切替の当日に入れて確かめる（NOT RUN）
- **確認**: `npm test` 149 件 PASS（Linux、Node 22、`3ecc969` と、そのあとの直し）
- **変更ファイル**: `README.md`、`docs/cutover-guide.md`、`docs/cloudflare-operations.md`、`docs/deploy-step-014.md`、`review_feedback/OPS-003_A10_summary.md`、`feature_list.json`、この文書
- **NOT RUN**: Codex のレビュー

## OPS-003 Cloudflare の運用の文書と、切替のあとの計画 — Claude 2026-12-29

> Ryota 2026-12-29 の依頼のフェーズ C（C1〜C4）と D（計画の文書だけ）。ブランチ `ops-003-cloudflare-operations`（STEP-016 の上に作った。STEP-016 は `3eef318` でマージずみ）。文書だけで、コードと本番は変えていない。

- **変更ファイル**: `docs/cloudflare-operations.md`（新規。C1・C2・C3）、`docs/roadmap-post-cutover.md`（新規。D）、`review_feedback/OPS-003_A1〜A9_summary.md`、`review_feedback/STEP-018_A1_summary.md`、`README.md`、`docs/inflow-setup.md`、`docs/cutover-guide.md`（解約後のトークンの再発行の順番）、`docs/deploy-step-014.md`（切替のあとに戻せる版）、`feature_list.json`、`progress.md`
- **C4（切り戻しの 3 か所の一致）**: `docs/webhook-failover.md`・`docs/cutover-guide.md` の 5・管理画面の設定ページの順番は STEP-016 でそろえた。管理画面にも、2026-12-29 17:26 の反映で出るようになった
- **PASS**: Cloudflare の上限と料金を、2026-12-29 に公式文書で確かめた（出典は文書の末尾）
- **Codex 呼び出し**: OPS-003-A1（1/10、`665aa93`、パッチ SHA-256 `e6d64cff452b9dbecaa3349c80b687b9b25a69c02069376801954b93700e99ba`）FAIL（P1 2・P2 1）。3 件とも直した。要約は `review_feedback/OPS-003_A1_summary.md`
- **Codex 呼び出し**: OPS-003-A2（2/10、`08ffe9f`、パッチ SHA-256 `0bb094b4e48620cf2d9cef5d1ba8f760b99ee37221a25ed23320f51a4ba9293e`）FAIL（P1 2）。D1 の復元の手順を直した（対象のチャネルを先に確かめる、結果が分からない予約返信を自動の送信から外す）。要約は `review_feedback/OPS-003_A2_summary.md`
- **Codex 呼び出し**: OPS-003-A3（3/10、`42ff3e1`、パッチ SHA-256 `25ff4c1a1d9bcb1d69f3915bacf157ec16cf147b04d9a7493cf428760ce23ca2`）FAIL（P1 2・P2 1）。D1 の復元の手順で、もともと止めていた配信を再開しない・始まっていた一斉配信を送り直さないようにした。要約は `review_feedback/OPS-003_A3_summary.md`
- **Codex 呼び出し**: OPS-003-A4（4/10、`c232eb7`、パッチ SHA-256 `8aab19a0dab1b317c830369b06100661254bf213c8c4db1e938ee7a12e21599e`）FAIL（P1 5・P2 1、すべて D1 の復元の手順）。全体を戻して再開する手順は載せないことにした。要約は `review_feedback/OPS-003_A4_summary.md`
- **Codex 呼び出し**: OPS-003-A5（5/10、`966fa47`、パッチ SHA-256 `85bcf0dcbbb9f9f069737565e56bd8b66a758b3bc05c4805231f34e6ae007c40`）FAIL（P1 2・P2 1）。3 件とも直した。要約は `review_feedback/OPS-003_A5_summary.md`
- **Codex 呼び出し**: OPS-003-A6（6/10、`e54adc9`、パッチ SHA-256 `568aef46fbf1bd6f15ae9a2350418d66aeb7840a7c06569472da34700f9726b1`）**PASS**（P2 2）。1 件は直し、1 件（反映の前の確認）は A7 で一部だけと分かり、直し足した。要約は `review_feedback/OPS-003_A6_summary.md`
- **Codex 呼び出し**: OPS-003-A7（7/10、`789abb5`、パッチ SHA-256 `0eb9625e6466cb194c800239ab438ba848e5733ff8116dd7f8306bf903e36707`）FAIL（P1 1・P2 2）。3 件とも直した。要約は `review_feedback/OPS-003_A7_summary.md`
- **取り込み**: PR 31・33・34 をマージしたあとの `origin/main` を取り込み、`--file` の注意と、STEP-018 の残りの P2 を足した。`review_feedback/STEP-018_A1_summary.md` も、この PR に入れた
- **Codex 呼び出し**: OPS-003-A8（8/10、`2ea0479`、パッチ SHA-256 `0c43d071567c5c6bc5706bc66a2832790ca25aa1de3dc908c9073977431744be`）FAIL（P0 0・P1 1・P2 5）。6 件とも直した。要約は `review_feedback/OPS-003_A8_summary.md`
- **本番への反映**: 2026-12-29 17:26 に `6e1b2a9`（PR 31・33・34）を反映。版 `6bd551fc-732e-48b2-9474-fd6348c1ee73`、前の版 `e53e94dd-c5ea-4e55-9772-de51d816b657`。Ryota が決定カード「マージした変更を、アンカレ・ステップの本番に反映してよいですか？」で「今反映してよい」を選択。`npm test` は Windows（Node 26.15.0）でも 149 件 PASS。migration・secret・Webhook は触っていない。停止のボタンを押しての確認は NOT RUN
- **Codex 呼び出し**: OPS-003-A9（9/10、`6d142ef`、パッチ SHA-256 `bbdf7359949140a169ac510a18f8a832749feacaaf8dccc4388f5e4f3b849e36`）FAIL（P0 0・P1 1・P2 1。どちらも解約後のトークンの再発行）。古いトークンを 24 時間残す手順にして、2 件とも直した。要約は `review_feedback/OPS-003_A9_summary.md`
- **A10 の前の読み直しで見つけたもの**: 切替のあとに、切替の前の版へ「Deployments」で戻すと、LINE の secret もテスト用に戻る（Cloudflare の公式文書で確認。本番で戻す試験はしていない）。`docs/cloudflare-operations.md` の 7 を直した
- **NOT RUN**: A9 の修正の Codex レビュー（A10）。Access・WAF の設定（提案だけ）。Time Travel での復元
- **自分の解釈で決めたこと**: 切替のあとは、STEP-013 より STEP-015 を先にする案にした
- **人が確かめる項目**: (1) 管理画面に Access をかけるか (2) 切替のあとの順番

## STEP-018 入会完了のあとに届いた申込 — Claude 2026-12-29

> STEP-017 の合格（A3）で残った P2 を直す。ブランチ `step-018-late-entry-form`（PR 33 のマージ `8aa7a7d` の上）。

- **範囲（自分の解釈で決めたもの）**: 「入会完了」を押してから、そのメッセージが送られるまでの間に、本人が申込の QR・キーワードを送ったときだけ。申込フォームは始めず、いつもの受付の返信（「確認してから順次返信いたします」）をして、「未返信」とスタッフへの通知に「［入会の処理待ち］メンバー登録申込（…）」と出す。同じ店舗の申込でも同じ。入会完了が送られたあとの申込は、今までどおり
- **変更ファイル**: `src/engine.js`、`test/engine.test.js`、`docs/cutover-guide.md`、記録（`feature_list.json`・この文書・`review_feedback/STEP-017_A3_summary.md`）
- **確認**: `npm test` 149 件 PASS（Linux、Node 22）。本番 D1・LINE・Windows は NOT RUN
- **PR 33 のマージ**: `6f0c610` を `8aa7a7d` でマージ（Codex STEP-017-A3 PASS、3/10、パッチ SHA-256 `1d552aec7d3473355fb8e570347d0d44de9baf34c626b1836d1c987bffaf261d`）。本番への反映は、OPS-003 の記録を見る（2026-12-29 17:26）

- **Codex 呼び出し**: STEP-018-A1（1/10、`88cd6a2`、パッチ SHA-256 `6be65da8f63fd5d42c5ec3a5c6edc678da1ecb76368bf959bcc486068201ed5b`）**PASS**（P0 0・P1 0・P2 4）。PR 34 は `6e1b2a9` でマージ。3 件は切替のあとに直し（`docs/roadmap-post-cutover.md`）、1 件は事実とちがう。要約は `review_feedback/STEP-018_A1_summary.md`

## STEP-017 切替の道具と手順書の磨き上げ — Claude 2026-12-29

> Ryota 2026-12-29「あと10回レビューしてブラッシュアップしてください。」。ブランチ `step-017-cutover-polish`（PR 31 のマージ `3eef318` の上）。

- **範囲（自分の解釈で決めたもの）**: PR 31 はこの依頼の直前にマージしたので、新しい ID と PR で続ける。見る範囲は、STEP-016 で変えたもの全体（`552b990` から）。レビューは最大 10 回。合格が出たら、そこで終える。PR 32（OPS-003）は、これまでの回数の残りを使い、この 10 回には数えない
- **PR 31 のマージ**: `9f81b9e` を `3eef318` でマージ。Codex の PASS が無いままの、今回だけの例外。Ryota 2026-12-29、決定カード「Codexの合格が無いまま、PR 31を今回だけマージしてよいですか？」で「今回だけマージする」を選択。本番への反映は NOT RUN
- **Codex 呼び出し**: STEP-016-EXTRA3-A1（1/10、`3eef318`、パッチ SHA-256 `9ec9c31c1b40e3209f58148105658d725330bb5dc67c3957c81468e3f737bd9b`）FAIL（P0 0・P1 4・P2 5）。Claude が見つけた 1 件と合わせて 10 件に対応した。`npm test` 144 件 PASS（Linux、Node 22）。要約は `review_feedback/STEP-016-EXTRA3_A1_summary.md`。レビューの名前は、PC の道具の都合で STEP-016-EXTRA3 を使う
- **Codex 呼び出し**: STEP-016-EXTRA3-A2（2/10、`d4fd6b1`、パッチ SHA-256 `35d28a45e1ec707207a2365ca4ebc2fce9491119dd738dfd8e63b629b20d82de`）FAIL（P0 0・P1 4・P2 4）。8 件とも対応した。`npm test` 144 件 PASS（Linux、Node 22）。要約は `review_feedback/STEP-016-EXTRA3_A2_summary.md`
- **Codex 呼び出し**: STEP-016-EXTRA3-A3（3/10、`32fa08c`、パッチ SHA-256 `d5815982b0cf3d4ffa68002982eea499fad4c5cc7e0cdadc96c10ce62703d1a2`）FAIL（P0 0・P1 3・P2 5）。8 件に対応した（古いボタンをほぼ同時に 2 回押したときの案内 2 通だけは、そのまま）。`npm test` 144 件 PASS（Linux、Node 22）。手元の D1 に 1,200 人分の作り物を入れた通しの確認も PASS（保留 81 件が始まり、重複 0・残り 0）。要約は `review_feedback/STEP-016-EXTRA3_A3_summary.md`
- **Codex 呼び出し**: STEP-016-EXTRA3-A4（4/10、`ea7dd36`、パッチ SHA-256 `315e693351d2e0c777f971ff6117f2c936416c3621ce5308f33dbc1309ae0ba8`）FAIL（P0 0・P1 4・P2 3）。7 件とも対応した（「入会完了」で 1 番のあいさつも止める、など）。`npm test` 145 件 PASS（Linux、Node 22）、手元の D1 の通しも PASS。要約は `review_feedback/STEP-016-EXTRA3_A4_summary.md`
- **Codex 呼び出し**: STEP-016-EXTRA3-A5（5/10、`fe42a0b`、パッチ SHA-256 `c021bd86e3b022f6f016f59e10cc193964c73e0ed3ea2612176de59963b6adba`）FAIL（P0 0・P1 3・P2 3）。6 件とも対応した（切り戻しの手順を 4 か所でそろえ、テストで見る。ブロックの解除で見込み客に戻さない）。`npm test` 147 件 PASS（Linux、Node 22）、手元の D1 の通しも PASS。要約は `review_feedback/STEP-016-EXTRA3_A5_summary.md`
- **Codex 呼び出し**: STEP-016-EXTRA3-A6（6/10）は、始まる前に利用枠が切れて判定なし。A7（7/10、`1355d7a`、パッチ SHA-256 `a837c0f37a29e680dc4dbd8bb01ad609e8ca8d535974874c987498cb1d3666c7`）FAIL（P0 0・P1 1・P2 1）。2 件とも対応した。`npm test` 147 件 PASS（Linux、Node 22）。要約は `review_feedback/STEP-016-EXTRA3_A7_summary.md`
- **Codex 呼び出し**: STEP-016-EXTRA3-A8（8/10、`4a46fde`、パッチ SHA-256 `934047fd0f271c68963facbec35eb05ca5589a320184201713e1543f1107988a`）FAIL（P0 0・P1 1・P2 2）。3 件とも対応した（切り戻しで移す先を、届いた通ごとの表にまとめた）。`npm test` 147 件 PASS（Linux、Node 22）。要約は `review_feedback/STEP-016-EXTRA3_A8_summary.md`
- **Codex 呼び出し**: STEP-016-EXTRA3-A9（9/10、`579f690`、パッチ SHA-256 `5ebc235b71e529f342dd6f38e9d7cf9b65c1e34a7c02083ab6366d9ff8cbd40e`）FAIL（P0 0・P1 3・P2 2。どれも切り戻しの手順）。CRM の今の位置をそのまま出す `state.sql` を足して、5 件とも対応した。`npm test` 148 件 PASS（Linux、Node 22）、手元の D1 の通しも PASS（`state.sql` を含む）。要約は `review_feedback/STEP-016-EXTRA3_A9_summary.md`
- **Codex 呼び出し**: STEP-016-EXTRA3-A10（10/10、`62509c5`、パッチ SHA-256 `6a419a439fdd04514413aa967ff9b0bf376db812de0efa6b88c51106cbca1d36`）FAIL（P0 0・P1 2・P2 4。切り戻しと予行だけ）。6 件とも対応した。**直したあとの版は Codex のレビューを受けていない**（回数を使い切った）。`npm test` 148 件 PASS（Linux、Node 22）、手元の D1 の通しも PASS。要約は `review_feedback/STEP-016-EXTRA3_A10_summary.md`
- **持ち主の言葉**: Ryota 2026-12-29「レビュー合格するまで改善してください」。その 22 秒前に決定カードで「今回だけマージする」を選んでいるが、あとの言葉で置きかわったと Claude が解釈し、マージせずにレビューを続ける
- **Codex 呼び出し**: STEP-017-A1（1/10、`7610ea5`、パッチ SHA-256 `2e7827c6976b5d43cb1acc84e4ad2193219fe9e75ad0da906f78b213be055b46`）FAIL（P0 0・P1 1・P2 4。どれも切り戻しのとき）。5 件とも対応した。「入会完了」を別の店舗で押し直すと、前の店舗の分が止まるようにした。`npm test` 148 件 PASS（Linux、Node 22）、手元の D1 の通しも PASS。要約は `review_feedback/STEP-017_A1_summary.md`
- **Codex 呼び出し**: STEP-017-A2（2/10、`13f345b`、パッチ SHA-256 `bdbe88f29958eede7a7cdbe3bb3332a3beafe3245fe9089db40814a29f66d3b9`）FAIL（P0 0。見出しは P1 3・P2 1、本文の最終評価は 4 件とも P2）。4 件とも対応した。「入会完了」は、4 店舗すべての申込フォームを止めるようにした。`npm test` 148 件 PASS（Linux、Node 22）、手元の D1 の通しも PASS。要約は `review_feedback/STEP-017_A2_summary.md`
- **お客様に見える変更（自分の解釈で決めたもの）**: CRM が知らないボタンを押すと、「このボタンは、今は使えなくなりました。お手数ですが、ご用件やご回答を、このトークに文字で送ってください。スタッフが確認します。」と返す。文面は Ryota に確かめてもらう

## STEP-016 切替のブロッカーをなくす — Claude 2026-12-29

> Ryota 2026-12-29 の依頼のフェーズ B（B1〜B7）と、README の「プロライン解約ゲート」。ブランチ `step-016-cutover-blockers`（DOC-001 の上に作った。DOC-001 を先にマージする）。

- **変更ファイル（文書）**: `docs/deploy-step-014.md`（B1、新規。反映ずみの記録と止め方）、`docs/cutover-guide.md`（B2・B6 と監査の G1〜G6）、`docs/cutover-rehearsal.md`（B3、新規）、`docs/acceptance-test-line.md`（B4、新規）、`docs/legacy-line-urls.md`（B5、新規）、`docs/webhook-failover.md`、`README.md`、`feature_list.json`
- **変更ファイル（コード）**: `src/stop.js`（新規。「配信をすべて止める」のスイッチ）、`src/engine.js`・`src/broadcast.js`・`src/rules.js`（送る直前の SQL でスイッチを確かめる。`src/engine.js` は、タグの変更でも更新時刻を変える）、`src/extra-pages.js`（停止のボタンと、切り戻しの案内）、`scripts/lib/cutover.mjs`・`scripts/cutover.mjs`（`stop.sql`、`--since`、停止後に動きがあった人の一覧）、`scripts/lib/proline.mjs`・`scripts/import-proline.mjs`（`--after` のくり返し、同じ秒の履歴の見分け）、`scripts/check-import.mjs`（新規。取り込みの照合）、`scripts/d1-check.mjs`（新規。確認の SQL の結果を出す）、`scripts/d1-apply.mjs`（新規。Webhook を変えたあとの SQL を小分けに流す）、`scripts/lib/resume.mjs`（止め始めた時刻を使う）、`scripts/link-menus.mjs`（CRM の今のメニューを使う。切り戻しで全員を元に戻す）、`scripts/setup-richmenus.mjs`（`--out`）、`scripts/export-proline.browser.js`（新規。プロラインの書き出し）、`test/cutover-routes.test.js`（B7、新規 17 件）
- **データベースの変更は無い**（`flags` は migration 0012 で作成ずみ。行が無ければ「動いています」）。**ただし、スイッチを使うには切替の前に `npm run deploy` が要る**（Ryota の許可のあと）。`docs/cutover-guide.md` の「始めてよい条件」に足した
- **切り戻しの順番を変えた**: 止める → Webhook を戻す → 停止中と結果待ち 0 人を確かめる → メニュー → プロラインを「稼働中」に戻す（最後）。前の文書は、CRM を止める手順が抜けていて、二重に届くおそれがあった
- **Codex 呼び出し**: DOC-001-A3（3/10、`66c5e7a`）PASS、PR 30 は `552b990` でマージ。STEP-016-A1（1/10、`c00a006`、パッチ SHA-256 `e6c56994d1dba29043a78b974ce4a8d008a0a4ca0fdd944c4af39e6f86980942`）FAIL（P0 2・P1 6・P2 2）。10 件とも対応した。要約は `review_feedback/STEP-016_A1_summary.md`
- **Codex 呼び出し**: STEP-016-A2（2/10、`797ecce`、パッチ SHA-256 `86577918b41764f2c99a57e264ffbdb004d3df64ba97c5d0cb6f2b8d2dcb1d2c`）FAIL（P0 0・P1 6・P2 2）。8 件とも対応した（1 は手順で防ぐ）。要約は `review_feedback/STEP-016_A2_summary.md`
- **受け入れ確認**: Ryota 2026-12-29「Aはパスです。4: 会員有無判定の送信が翌日18時になってますが、数分後に届きました。挙動はこれでオッケーです。」→ `docs/acceptance-test-line.md` の A1〜A4 を PASS にした。質問がすぐ届くのは設定どおりで、「翌日 18 時」は次へ進む時刻。表の書きまちがいを直した（本番 D1 の記録：12:08:15 あいさつ、12:10:26 質問）。コードの動きは変えていない
- **受け入れ確認**: Ryota 2026-12-29「B、C、Dオッケーです」→ B・C・D も PASS にした。続けて「Eオッケーです。」→ **A〜E すべて PASS**
- **予行の日時**: Ryota 2026-12-29「1/4〜1/5で都合のよい時間は9時です。」→ 1/4（月）9:00、予備 1/5（火）9:00（日の割り当ては Claude の読み取り）
- **Codex 呼び出し**: STEP-016-A3（3/10、`b70eb62`、パッチ SHA-256 `8db301f2967b0f3fb2967addc604d6c0de6c4fe7566c12c54720deeba4cc2005`）FAIL（P0 0・P1 4・P2 4）。要約と対応は `review_feedback/STEP-016_A3_summary.md`
- **Codex 呼び出し**: STEP-016-A4（4/10、`ca0370d`、パッチ SHA-256 `01a3744deffe0d87027138b7f3d8b362cea1f3d53fb3cb21b56c8eb038874281`）FAIL（P0 0・P1 7・P2 2）。要約と対応は `review_feedback/STEP-016_A4_summary.md`
- **Codex 呼び出し**: STEP-016-A5（5/10、`e18f505`、パッチ SHA-256 `ce8c67810230ef316b57a31d215be84f1827c931c8beb6e8fc7ba73506b40714`）FAIL（P0 0・P1 6・P2 2）。要約と対応は `review_feedback/STEP-016_A5_summary.md`
- **Codex 呼び出し**: STEP-016-A6（6/10、`71473f6`、パッチ SHA-256 `2a1d4a9fad1facabafc4ec0605743cf1ca37ea5468549740756b6743dce9ce5f`）FAIL（P0 0・P1 6・P2 3）。要約と対応は `review_feedback/STEP-016_A6_summary.md`
- **Codex 呼び出し**: STEP-016-A7（7/10、`fe609ee`、パッチ SHA-256 `0f014af72c7884b66b15d762b64feec875d21354f9e622543d40da1c555b727e`）FAIL（P0 0・P1 4・P2 2）。要約と対応は `review_feedback/STEP-016_A7_summary.md`
- **Codex 呼び出し**: STEP-016-A8（8/10、`f9d2751`、パッチ SHA-256 `0173d60c2e013035823e43ed20599a175413a42c8fe54b49969896baf3c5cc6f`）FAIL（P0 0・P1 4・P2 3）。要約と対応は `review_feedback/STEP-016_A8_summary.md`
- **Codex 呼び出し**: STEP-016-A9（9/10、`9e5bc63`、パッチ SHA-256 `c020562743ab0a6c67d1f3febdf4c46567d937afacd3675adfa1fe0d9e7a9a4e`）FAIL（P0 0・P1 3・P2 3）。要約と対応は `review_feedback/STEP-016_A9_summary.md`
- **Claude の読み直し**（`e585431`、PC で当日のコマンドを 1 行ずつ。Codex ではない）: 手順の抜けなど 8 件（P2 相当）。書き出しのファイル名に時刻を入れる、朝の書き出しの使い回しを止める、切り戻しの控えの上書きを止める、PowerShell での書き方、予行の 2 回目のコマンドなどを直した。Webhook を変えたあとに SQL のファイルを流すと、その間に届いたメッセージを落とすおそれがあることも、ここで見つけた（A10 のあと、`scripts/d1-apply.mjs` で小分けに流す形にした）
- **PASS（手元の D1）**: 切替の SQL を、作り物の 1,200 人で、`wrangler d1 execute --local`（本番ではない）に順番どおり流した。保留 81 件が予定どおり始まり、印の無い回・別の回・始めたあとの `last-users.sql` はエラーで止まった
- **Codex 呼び出し**: STEP-016-A10（10/10、`d9f29e4`、パッチ SHA-256 `6b6a2ae2bcefb03ddd163931dae4ed879bf82ffda897465a85f62bb27276c061`）FAIL（P0 0・P1 3・P2 4）。7 件とも直した。要約は `review_feedback/STEP-016_A10_summary.md`。**上限の 10 回を使い切った。** Ryota 2026-12-29、決定カード「PR 31（切替の道具と手順書）のレビューを、あと3回まで足しますか？」で「あと3回まで足す」を選択。続けて文字で「STEP-016-EXTRA の名前で、あと3回まで回してよい」
- **Codex 呼び出し**: STEP-016-EXTRA-A1（追加 1/3、`e4df206`、パッチ SHA-256 `047b0e77a15e95096e44c5131308db57f101bcee300df622fd1a8f1548d0d250`）FAIL（P0 0・P1 2・P2 4）。6 件とも直した。確認の一覧は、止め始めた日の 0:00 からに広げた。`npm test` 138 件 PASS（Linux、Node 22）。要約は `review_feedback/STEP-016-EXTRA_A1_summary.md`
- **Codex 呼び出し**: STEP-016-EXTRA-A2（追加 2/3、`d41ff23`、パッチ SHA-256 `ca267fae454a0ffb691ac034a388046e935f917019cef0c78b6449391a29f0c2`）FAIL（P0 0・P1 2・P2 3）。5 件と、Claude が見つけた 44 番の漏れ 1 件を直した。`npm test` 140 件 PASS（Linux、Node 22）。手元の D1 で 1,200 人の SQL も流し直して PASS。要約は `review_feedback/STEP-016-EXTRA_A2_summary.md`
- **Claude の読み直し**（`77e3816`、PC で。Codex ではない）: P1 相当 1 件（止めている間の新しい友だちがメッセージを送ると、手順の「何もしない」が先に当てはまり、あいさつが届かない）と P2 相当 4 件を直した。1 人につき全部の行を見る形にし、ボタンへの答えは一斉配信の除外から外した
- **Codex 呼び出し**: STEP-016-EXTRA-A3（追加 3/3、`269047d`、パッチ SHA-256 `7b9f3f5b4d9a68a958a019e33767a9516d3bf7d6bd62cf8d9ad3dd30e36ae2f1`）FAIL（P0 0・P1 2・P2 2）。P1 2 件と P2 1 件を直した（P2 の 1 件は理由を書いて変えない）。`npm test` 142 件 PASS（Linux、Node 22）。要約は `review_feedback/STEP-016-EXTRA_A3_summary.md`。追加の 3 回を使い切った
- **Claude の読み直し**（`d1e84ca`、PC で。Codex ではない）: P0・P1 なし。P2 1 件（メニューの確認が失敗したときのやり直し方）を手順書で直した
- **Codex 呼び出し**: STEP-016-EXTRA2-A1（直した所だけ、1/1、`28606bf`、パッチ SHA-256 `b189c990926a4b2f4a34e39b59bcad9cf98d5f2964555424c9d4c2eead695e89`）FAIL（P0 0・P1 1・P2 2。範囲の外の P0・P1 なし）。許可は決定カード「直した所だけ、あと1回」と、Ryota 2026-12-29「STEP-016-EXTRA2 の名前で、Codex をあと 1 回回してよい」。3 件とも直した。`npm test` 142 件 PASS（Linux、Node 22）。要約は `review_feedback/STEP-016-EXTRA2_A1_summary.md`。直した版は Codex の PASS が無いまま、Ryota の選択でマージした（STEP-017 の記録）
- **ふだんの動きの変更（自分の解釈で決めたもの）**: 「入会完了」を押すと、25・26 番（店舗・アクティブの質問）も止まる
- **Ryota にお願いすること（自分の解釈で決めたもの）**: 1/3 の 0:00 から配信を始めるまで、プロラインの画面でシナリオを手で動かさない（1/5 までの「会員登録完了」は動かしてよい）。1/5 の 17:30 からは、プロラインで一斉配信もしない
- **最後の差分の考え方を変えた**: 保留は、2 回目の書き出しの内容で入れ直す。CRM が先に動かした人と、2 回目の書き出しにいない人は自動で直さず、一覧に出して 1 人ずつ決める
- **`--again`（もう一度の切替）を外した**: この PR の途中で Claude が足したもの。1/6 には使わず、直すたびに漏れが見つかるため。もう一度切り替えるときは、その時に手順を作り、Ryota の許可まで配信を始めない
- **PASS**: `npm test` 135 件（Linux、Node 22、A10 の修正のあと）。本番の D1 で、一覧の SQL に使う書き方（複数行の VALUES、WITH RECURSIVE、5 つの UNION）が動くこと（お客様の表を読まない SELECT 2 回）。A6 の修正で足した書き方（確認の SQL 2 つと、別の回を止めるエラー）も、存在しない ID だけを使う SELECT 4 回で動いた。書き込む SQL は本番で動かしていない
- **NOT RUN**: A10 の修正の Codex レビュー、`scripts/d1-apply.mjs` を本番 D1 につないで動かすこと、メニューの切り替え・切り戻しを本番の LINE で動かすこと、`scripts/d1-check.mjs` を本番 D1 につないで動かすこと、`export-proline.browser.js` を実際のプロラインの画面で動かすこと（12/19 の書き出しの記録から作り直したもの）、最新データでの予行、本番への反映、定期実行を消す止め方
- **自分の解釈で決めたこと**: (1) 停止中も、1 人あてに予約した返信・お客様への自動返信・スタッフの返信は止めない (2) 止めても位置と予約の時刻は残す (3) 書き出しは、合わないときに保存を止める側に倒す
- **人が確かめる項目**: (1) `docs/webhook-failover.md` を読み、15 分で戻せるか (2) この版を本番に反映してよいか

## DOC-001 切替前の監査レポート — Claude 2026-12-29

> Ryota 2026-12-29「依頼：プロライン廃止に向けた anchorage-line-crm のレビュー・修正・ブラッシュアップ」のフェーズ A。ブランチ `docs-001-pre-cutover-audit`。

- **変更ファイル**: `docs/pre-cutover-audit-2026-12-29.md`（新規）、`feature_list.json`（DOC-001）、`progress.md`
- **記録の訂正**: 下の STEP-014 の記録は「本番 D1 での migration は NOT RUN」のままだが、12/22 に Ryota の許可で反映済み。12/29 に本番 D1 で `scheduled_messages.media`・`flags` があり `reply_media` が `on` であることを確かめた。依頼の B1（反映の手順書）は、これからの反映ではなく、反映済みの記録と止め方として書く
- **PASS**: `npm test` 115 件（Linux、Node 22、`ec713b1`）。本番の読み取り確認（管理画面 401、crm から step への 301、`/j/` 4 店舗、不正な署名の Webhook 401、配信用の画像・動画 27 件が R2 にあること）。本番 D1 の件数の SELECT（12/29 11:42 で 423 / 456 ファイル、211,500 / 227,798 件、失敗 0）
- **PASS（PC）**: `npm test` 115 件（Windows、`ec713b1`）。トーク内の画像・動画のコピーは 107 件中 106 件（残り 1 件は取得できない画像）。`cutover.mjs` は作り物の 1 人分のデータで動く
- **Codex 呼び出し**: DOC-001-A1（1/10、`d57dbdb`、パッチ SHA-256 `8ef95151664aa95b91bef8c3c0ed98254916716cd812cfa252ee656b8927ba93`）FAIL（P1 2・P2 2）。要約は `review_feedback/DOC-001_A1_summary.md`。4 件とも直した
- **Codex 呼び出し**: DOC-001-A2（2/10、`570b9a0`、パッチ SHA-256 `88a285acc86b006247839b5465ea3d5cd6e352e492f21650b9ec0ee4e62432eb`）FAIL（P1 1）。A1 の 4 件は直っている。要約は `review_feedback/DOC-001_A2_summary.md`。G6 に「失敗 0」と「済んだファイル数」の確認を足した
- **NOT RUN**: A2 のあとの修正の Codex レビュー（A3）、最新データでの予行、テスト用 LINE での操作
- **自分の解釈で決めたこと**: 依頼のフェーズ A・B・C を、1 つずつ別の作業 ID と PR に分ける
- **人が確かめる項目**: (1) 監査の 4 の表の Ryota 担当の行 (2) 「あいさつ」の文面が今のままでよいか

## STEP-014 1人あての返信に画像・動画を添付する（添付だけ） — Claude 2026-12-22

> Ryota 2026-12-22「ユーザへの送信には画像や動画を添付できるようにしてください。」。先に作った PR 28（STEP-012）は、送り直しのしくみまで広げて Codex の上限 10 回を使い切り、不合格のまま止めた。Ryota 2026-12-22 決定カードで「添付だけに絞る」を選択（新しい作業 ID とブランチ、レビューは最大 5 回）。ブランチ `step-014-reply-media`。

- **変えるもの**: 友だちの画面の返信と予約送信に、画像（JPEG・PNG）と動画（MP4）を、画像 URL も合わせて 4 つまで添付できる。本文と添付は 1 回の push にまとめる（1 通分）
- **変えないもの**: 送り方（今すぐの返信はその場で 1 回、予約は 5 分おきの定期実行で 5 件ずつ）、定期実行、一斉配信、シナリオ、Webhook。二重押し・途中で止まった予約などの前からある問題は直さない（STEP-013）
- **変更ファイル**: `src/reply-client.js`（新規。添付の確認と、画面で動く部分）、`src/admin.js`、`src/engine.js`、`migrations/0012_reply_media.sql`（`scheduled_messages.media` と `flags`）、`test/reply-media.test.js`（新規）、`test/fakedb.js`、`README.md`、`feature_list.json`、`progress.md`
- **PR 28 のレビューから取り込んだこと**: 壊れた添付の予約があっても画面を開ける・ほかの予約は送る。名前などを差し込んだあとの長さ（5000 文字）を送る前に確かめる。反映と戻しの手順。選んだファイルが URL で見られることを画面に書く
- **自分の解釈で決めたこと**: (1) 予約送信にも添付できる (2) 画像の URL 指定は残し、折りたたんだ (3) スタッフも添付できる (4) 動画は MP4 だけ（一斉配信と同じ。iPhone の MOV は断る）
- **Codex 呼び出し**: STEP-014-A1（1/5、`ea9b4cf`、パッチ SHA-256 `c24f2582bd3135ad07d349ded422d8005a6501d18cda0a8598c37630f332f388`）FAIL（P1 2・P2 8。うちこの PR で入ったものは P1 1・P2 4）。要約は `review_feedback/STEP-014_A1_summary.md`
- **A1 のあとの修正**: 前の版に戻す前に、添付のある予約の受け付けをデータベースで止める手順にした。添付の形をきびしく確かめる。予約を送るときも、画像 URL と合わせて 4 つまでを確かめる。複数選んだうち 1 つでも失敗したら、どれも付けない。テストを足した
- **Codex 呼び出し**: STEP-014-A2（2/5、`dc7fa8f`、パッチ SHA-256 `9e45f633e55a34abb8f38ad7fd5670179723d5930edbd4157bf28193c98e78e6`）この PR の P0/P1：FAIL（P1 1・P2 6）。main からあるもの：P1 1・P2 5。要約は `review_feedback/STEP-014_A2_summary.md`
- **A2 のあとの修正**: 返信の画面の行き先を `/admin/user/…/reply` に変えた（前の版に戻したあと、開いたままの画面から送っても、添付を落とさずに 404 で断る）。反映と戻す手順に、列の確認・やり直し・番号の控えを足した。ブラウザで戻ったときに、本文だけが残った下書きや送信済みの下書きを出さない。アップロード中は画像 URL を変えられない
- **Codex 呼び出し**: STEP-014-A3（3/5、`ba684f7`、パッチ SHA-256 `4ac0b76f4fca6350f22ef0669978fe1bc67cc1f0b09a563d22f0c04df856e2ff`）この PR の P0/P1：FAIL（P1 1・P2 6）。main からあるもの：P1 1・P2 5。要約は `review_feedback/STEP-014_A3_summary.md`
- **A3 のあとの修正**: 前の版に戻す手順に、添付のある予約の番号をすべて記録し、取り消したもの・途中のものを 1 件ずつどう届けるか決めることを足した。出し直すときは、前の版の定期実行が終わるまで 20 分待ってから受け付けを開ける。`/reply` は返信だけを受け付ける
- **Codex 呼び出し**: STEP-014-A4（4/5、`202bf69`、パッチ SHA-256 `0343ffed54e51754867e2514dfabe19465de9906454bdcf40638035856bfb251`）この PR の P0/P1：FAIL（P1 2・P2 7）。main からあるもの：P1 1・P2 5。要約は `review_feedback/STEP-014_A4_summary.md`
- **A4 のあとの修正**: 問題が出たときに前の版へ戻す手順（取り消し・手での送り直し）をやめ、新しい添付だけを止める設定 `REPLY_MEDIA`（`wrangler.toml`）にした。予約ずみの添付はそのまま送る。前の版に戻してよいのは、添付のある予約が送り終わって 0 件のときだけ。送れなかったあとの画面の、ほかの操作とリンクの行き先を直した
- **Codex 呼び出し**: STEP-014-A5（5/5、`75e76db`、パッチ SHA-256 `9dfede56fc6e741fa9bce7b77dd2ba651cca7671430773d13d598db7d58bf4ac`）この PR の P0/P1：FAIL（P1 2・P2 6）。main からあるもの：P1 2・P2 5。要約は `review_feedback/STEP-014_A5_summary.md`。**上限の 5 回を使い切ったので、マージせずに止めた**
- **A5 のあとの修正**（Codex は見ていない）: `REPLY_MEDIA` の初期値を `off` にし、使えるようにするのは、前の版の定期実行が終わったのを確かめたあとの別の deploy にした。一度使えるようにしたら前の版には戻さない（直して出す）と決めた。古い履歴を見ながらの操作で、その位置を保つ
- **持ち主の決定**: Ryota 2026-12-22 決定カード「PR 29のレビューが上限5回に達しました。追加して仕上げてよいですか？」で「2回追加して仕上げる」（前からある問題 2 件は別の作業に回し、この PR の重要な指摘が消えたらマージする）を選択。レビューは合わせて 7 回まで。main からある P1 2 件は、予約の詰まり＝STEP-013、テスト用の環境が本番と分かれていない＝STEP-015 に残す
- **Codex 呼び出し**: STEP-014-A6（6/7、`ddce806`、パッチ SHA-256 `0e2dd95b9c1eb2b83dcddac8242cd211129e88dbacff11203028bb68dcb09710`）この PR の P0/P1：FAIL（P1 2・P2 7）。main からあるもの：P1 2・P2 5。要約は `review_feedback/STEP-014_A6_summary.md`
- **A6 のあとの修正**: 添付の入り切りを、`wrangler.toml` の `REPLY_MEDIA` からデータベース（`flags` の `reply_media`。行が無い・読めないときは止める）に移した。deploy や版の URL では変わらず、止める・使えるようにするのは SQL 1 行ずつ。添付の無い予約は `media` の列に触れない（migration の前でも予約できる）。断られた返信でも、見ていた古い履歴の位置を保つ
- **PASS**: `npm test` 115 件（Linux、Node 22、A6 の修正のあと）。`origin/main` のコードに新しい画面の送り先で送ると、今すぐ・予約とも 404 で、送信も保存もしないことを確かめた。ヘッドレスの Chromium で、LINE と R2 を偽物にして、画像 2 枚と 9MB の動画の添付・外す・送信・予約、MOV・5 つ・画像 URL と合わせて 5 つ・一部だけ失敗・空・アップロード中の送信を断ることを確かめた（中身の無い MP4 なので、表紙の自動作成と再生は確かめていない）
- **NOT RUN**: A6 の修正の Codex レビュー（STEP-014-A7、最後の 1 回）、実際の LINE での受信、iPhone・Android の実機、Windows での `npm test`、本番 D1 での migration と戻し
- **人が確かめる項目**: (1) テスト用アカウントの自分あてに、画像と動画を送って、LINE で開けること (2) 予約でも届くこと

## STEP-003 A9 の軽い指摘（P2）を直す — Claude 2026-12-21

> PR 26（`603d7ea`）は Codex A9 が PASS（P2 2 件）、Claude がマージした（`3acab78`）。P2 2 件をこの PR で直す。ブランチ `step-003-a9-docs`。STEP-003 の Codex は 9/10 回使ったので、この PR のレビュー（A10）が最後の 1 回。

- **変更ファイル**: `docs/cutover-guide.md`（総当たりの間の止め方は 30 以上のあいだ続く。「待てば入れる」は自分の接続元だけのとき）、`review_feedback/STEP-003_A8_summary.md`・`OPS-002_A7_summary.md`（原文のラベル）、`review_feedback/STEP-003_A9_summary.md`、`progress.md`
- **確かめたこと**: 文言はログイン制限のコード（`LOGIN_LIMIT` の `maxKeys: 30`、総当たりの間は `{ locked: windowMs }`）を読んで合わせた
- **NOT RUN**: Codex のレビュー（STEP-003-A10、最後の 1 回）。`npm test` は文書だけの変更なので CI に任せる

## STEP-003 A8 の軽い指摘（P2）を直す・A8/A7 の記録 — Claude 2026-12-21

> PR 24（STEP-003、`8092c86`）は Codex A8 が PASS（P2 3 件）、PR 25（OPS-002、`594e818`）は Codex A7 が PASS（指摘なし）。どちらも CI 成功のうえで、Claude が先頭の SHA を指定してマージした（マージコミット `3986eb3`・`182d1f4`）。A8 の P2 3 件を、手順書の「P2 はマージを止めない。別の PR にする」に沿って、この PR で直す。ブランチ `step-003-a8-docs`。

- **変更ファイル**: `docs/cutover-guide.md`（429 の文を実際のものに、総当たりの間の待ち時間は目安、503・Retry-After: 60）、`review_feedback/STEP-003_A7_summary.md`（ラベル）、`review_feedback/STEP-003_A8_summary.md`、`review_feedback/OPS-002_A7_summary.md`、`progress.md`
- **確かめたこと**: 文言は `src/admin.js` の 429・503 の応答と、ログイン制限のコード（総当たりの間は `{ locked: windowMs }`）を読んで合わせた
- **Codex 呼び出し**: STEP-003-A9（9/10、`603d7ea`、パッチ SHA-256 `6589e1476e22a6c2d495511429c1e5f713049888ca1515aa5f626b73423d93d1`）PASS（P2 2 件）。CI 成功のうえで Claude が `603d7ea` を指定してマージ（`3acab78`）。PC（Windows）の `npm test` 101 件 PASS。要約は `review_feedback/STEP-003_A9_summary.md`
- **人が確かめる項目**: (1) `main` のルールセット (2) PR 15 の本番への反映（migration 0011 を先に本番 D1 へ）は持ち主の確認待ち

## OPS-002 A5 の軽い指摘（P2）を直す — Claude 2026-12-21

> PR 22 は `f5a92bc` で Codex A5 が PASS。Ryota 2026-12-21 決定カードで「マージしてよい」を選択し、Claude が PR 1（`fc70162`、マージ `613e7f3`）と PR 22（`f5a92bc`、マージ `e5740d6`）をマージした。A5 の P2 2 件は、手順書の「P2 はマージを止めない。別の PR にする」に沿って、この PR で直す。ブランチ `ops-002-a5-p2`。

- **変更ファイル**: `.claude/hooks/guard.py`（`block()` が stderr に書けなくても exit 2、説明文）、`.claude/hooks/test_guard.py`（テスト 1 件）、`review_feedback/OPS-002_A5_summary.md`、`progress.md`
- **PASS**: `python3 .claude/hooks/test_guard.py` ALL PASS（Linux）。直す前の guard は、stderr を閉じると exit 0 になることを確かめた
- **NOT RUN**: Codex のレビュー（OPS-002-A6）
- **人が確かめる項目**: `main` のルールセット（PR 必須・force push 禁止・削除禁止・CI 必須）

## OPS-002 PR のマージを Claude にまかせる — Claude 2026-12-21

> Ryota 2026-12-21「まぜマージできないの？」「毎回まかせたいのでルールを変えるPRを作って」。ブランチ `ops-002-claude-merge`（`ops-001-review-harness` の上に作った）。

- **変更ファイル**: `docs/MERGE_PROCEDURE.md`（マージ担当を Claude に、マージしてよい条件、決まった形）、`.claude/hooks/guard.py`・`test_guard.py`・`guard_config.json`（`claude_merges_prs`。決まった形の `gh pr merge` と `gh api PUT .../merge` だけ通す）、`.claude/settings.json`（`gh pr merge` を deny から外した。allow にも入れない（A1 で一度 allow に入れたが、A1 指摘2 で外した）ので、PC では毎回たずねられる）、`CLAUDE.md`、`AGENTS.md`、`README.md`、`.claude/commands/team-cycle.md`、`feature_list.json`
- **自分の解釈で決めたこと**: (1) マージはマージコミットだけ、先頭の SHA を必ず指定（squash・rebase・`--admin`・自動マージ・ブランチ削除は通さない） (2) マージしてよいのは、Codex が先頭の SHA そのものを PASS したときだけ（A1 指摘3 で「文書だけなら可」の例外をやめた） (3) Claude の権限を広げる PR は、持ち主の確認がないとマージしない (4) 本番への反映は、これまでどおり毎回持ち主に確かめる (5) 既定の設定（`guard_config.json` が無いとき）はマージを止めたまま
- **Codex 呼び出し**: OPS-002-A1（1/10、`9aec9ab`、パッチ SHA-256 `37b5ac9dd9683cf277c4cea88900db615811629c09f78c66c2a0e387309856f2`）FAIL（P1 3・P2 1）。要約は `review_feedback/OPS-002_A1_summary.md`。直して A2 へ
- **Codex 呼び出し**: OPS-002-A2（2/10、`ce85ed0`、パッチ SHA-256 `0b69c0042feaefd069b72672d570d6fd8bb395ad88610050b477edc0509e578e`）FAIL（P1 3・P2 1）。A1 の 3・4 は RESOLVED。要約は `review_feedback/OPS-002_A2_summary.md`。直して A3 へ
- **Codex 呼び出し**: OPS-002-A3（3/10、`9c9306d`、パッチ SHA-256 `e20a6937263cb0afece44178d4026c185c9fb7a411ecef53f8bcff709c32888b`）FAIL（P1 3・P2 2）。A2 の 1・2・4 と A1 の 1 は RESOLVED。要約は `review_feedback/OPS-002_A3_summary.md`
- **Codex 呼び出し**: OPS-002-A4（4/10、`3668b1c`、パッチ SHA-256 `b6bd994f0d96f67dee92192b8e499b7e71ded59e4b67ae37b1d7f018d48cf450`）FAIL（P1 1・P2 1、どちらも guard の入口）。A3 の 1・3 は ACCEPTED、4・5 は RESOLVED。要約は `review_feedback/OPS-002_A4_summary.md`
- **PASS**: `python3 .claude/hooks/test_guard.py` ALL PASS（Linux、A3 のあと）。`9c9306d` では Ryota の PC（Windows、Python 3.12.10）でも ALL PASS（PASS 531 行・FAIL 0 行）
- **NOT RUN**: A4 のあとの修正の Codex レビュー（A5）。`scripts/test-launchers.ps1` は変えていない（CI で回る）
- **持ち主の決定**: Ryota 2026-12-21 決定カード「マージをまかせる仕組み、どこまで固めますか？」で「柵として受け入れて進める」を選択。A3 の P1 #1（gh の実行ファイル・トークン）と #3（GitHub 側での強制）は ACCEPTED
- **人が確かめる項目**: (1) `main` のルールセットで CI（checks・launchers）を必須にする (2) この PR 自体は権限を広げる変更なので、マージの前に持ち主に確かめる

## OPS-001 Codex レビュー A4（PASS）と軽い指摘への対応 — Claude 2026-12-21

> Ryota 2026-12-21「上限を10回にして続けてください。」

- **Codex 呼び出し**: OPS-001-A2（2/10、ランチャーの不具合で NOT RUN）、A3（3/10、FAIL）、A4（4/10、`d7230e6`、パッチ SHA-256 `2f27e72ad595b710947208b5418f792f80a15a6d76fe4513d0683c2e50e45810`、**PASS**、P2 3 件）、A5（5/10、`b76d92a`、パッチ SHA-256 `7694f03e70ba044015cc5ae00207a120fc26aa45ff48b2807e721f87e2327ab9`、**PASS**、P2 2 件）。要約は `review_feedback/OPS-001_A3_summary.md`・`OPS-001_A4_summary.md`・`OPS-001_A5_summary.md`
- **A5 の P2 への対応（レビューしていない）**: CLAUDE.md と team-cycle.md の書き方を「Claude の解釈。持ち主の確認待ち」にそろえた。この記録にレビューしたコミットとパッチの SHA-256 を足した
- **変更ファイル**: `.claude/commands/team-cycle.md`・`CLAUDE.md`（3 往復の決まりを 10 回の上限に置きかえたと明記）、`scripts/test-launchers.ps1`（上限を AST で確かめる）、`review_feedback/OPS-001_A3_summary.md`（独立性の限界）
- **自分の解釈で決めたこと**: 「上限を10回にして続けて」は、STEP-003 が 4 回使ったあとの指示なので、「3 往復で止める」決まりも外す意味と解釈した。持ち主に報告する。
- **PASS**: `python3 .claude/hooks/test_guard.py` ALL PASS
- **NOT RUN**: `scripts/test-launchers.ps1`（クラウドに PowerShell が無い。CI の Windows ジョブで回る）、A4 のあとの修正の Codex レビュー
- **人が確かめる項目**: (1) `main` のルールセット (2) 3 往復の決まりを外した解釈でよいか

## OPS-001 Codex レビュー A1 の指摘への対応 — Claude 2026-12-21

> Ryota 2026-12-21「レビュー体制の PR 1 と PR 15 を確認して」、決定カードで「PC で Codex を動かす」を選択。

- **Codex 呼び出し**: OPS-001-A1（1/4）、判定 FAIL（P1 5・P2 2）。要約は `review_feedback/OPS-001_A1_summary.md`
- **変更ファイル**: `.claude/hooks/guard.py`・`test_guard.py`（設定が無くても codex・grok はランチャー専用）、`.claude/settings.json`（ask の追加）、`scripts/run-codex-review.ps1`（プロジェクトの MCP も止める、確かめてからフォルダを作る）、`scripts/run-grok-critique.ps1`、`.claude/commands/team-cycle.md`・`CLAUDE.md`（原文は PC に、公開は要約だけ）、`.github/workflows/ci.yml`、`README.md`
- **PASS**: `python3 .claude/hooks/test_guard.py` ALL PASS、`npm test` 98 件 PASS（Node 22）
- **NOT RUN**: `scripts/test-launchers.ps1`（CI の Windows ジョブで回る）、A1 のあとの変更の Codex レビュー（A2）
- **人が確かめる項目**: (1) GitHub の `main` のルールセット（PR 必須・force push 禁止） (2) A2 の結果

## OPS-001 Codex・Grok のレビュー体制 — Claude 2026-12-20

> Ryota 2026-12-20「anchorage-smash-studio のように Codex や Grok でもレビューするようにハーネス体制を組んでください」。ブランチ `ops-001-review-harness`。

- **変更ファイル**: `CLAUDE.md`、`AGENTS.md`、`docs/MERGE_PROCEDURE.md`、`progress.md`、`feature_list.json`、`.claude/`（settings・guard・session_start・team-cycle・concept-brief）、`.codex/config.toml`、`.grok/config.toml`、`scripts/run-codex-review.ps1`・`run-grok-critique.ps1`・`launcher-common.ps1`・`list-codex-mcp-servers.py`・`test-launchers.ps1`、`.github/`（CI・PR の書式）、`README.md`、`.gitignore`、`package.json`（test の書き方）
- **しくみ**: anchorage-smash-studio の `docs/harness/install.py` でテンプレートを入れ、ランチャー 2 本と `/team-cycle` を写して、このプロジェクト用（npm test、LINE・D1・個人情報の重点、Codex に MCP を渡さない）に書き換えた。
- **自分の解釈で決めたこと**: `npm test` の `node --test test/` が Node 22 ではフォルダを読めず失敗したので、`node --test "test/*.test.js"` に直した（Windows でも同じ書き方で動く）。自動マージは「いいえ」（持ち主が決めるまで）。deploy・本番 D1・secret は settings の ask（毎回たずねる）。凍結ファイルは無し。Grok に渡さないものに「お客様の情報（名前・LINE のユーザー ID・トークの文面）」を足した。
- **PASS**: `python3 .claude/hooks/test_guard.py`（Linux, ALL PASS）、`npm test`（Node 22, 62 件 PASS）、guard の手動確認（codex・grok の直接起動、main への push、gh pr merge が止まり、ランチャーと npm test は通る）
- **NOT RUN**: `scripts/test-launchers.ps1`（Windows で。CI の launchers ジョブで回る）、実際の Codex・Grok の起動（PC で確かめる）
- **人が確かめる項目**: (1) GitHub の Codex 連携がこのリポジトリに入っているか（`@codex review` に返事が来るか） (2) 自動マージを許すか (3) `main` のブランチ保護を入れるか

## <作業 ID> <ひとことの題> — <担当> <YYYY-MM-DD>

> 持ち主の指示（日付と言葉をそのまま）。ブランチ `<名前>`（PR #<番号>）。

- **変更ファイル**:
- **しくみ**:
- **自分の解釈で決めたこと**:
- **PASS**: （実行した確認と、コマンド・対象のバージョン）
- **NOT RUN**: （実行していない確認と、その理由）
- **レビューの指摘と対応**:
- **人が確かめる項目**: (1) (2) (3)
