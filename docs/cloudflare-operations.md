# Cloudflare の運用（アンカレ・ステップ）

無料プランで動かすための、しくみ・上限・ふだんの見方・困ったときの手順です。料金と上限は **2026-12-29 に Cloudflare の公式文書で確かめた値**です。変わることがあるので、判断の前に末尾のリンクで見直してください。

> 本番に書き込む操作（`npm run deploy`、`wrangler d1 execute --remote`、`wrangler secret put`、Time Travel での復元）は、**毎回 Ryota の許可のあと**に行います。

## 1. 全体の形

| もの | 名前 | 役割 |
|---|---|---|
| Worker | `anchorage-line-crm` | LINE の受け口（`/webhook`）、管理画面（`/admin`）、入会 QR（`/j/…`）、クーポン（`/c/…`）、リンク（`/l/…`・`/f/…`）、画像（`/media/…`） |
| D1 | `anchorage-line-crm` | 友だち・トーク・シナリオ・一斉配信の記録 |
| R2 | `anchorage-line-media` | 画像・動画 |
| 定期実行（cron） | 5 分おき | 下の 5 |

### URL と `anchorage.asia` のゾーンの関係
`anchorage.asia` のゾーン（DNS）は、ホームページ（`www`）とアンカレ・ステップ（`step`・`crm`）が**同じ Cloudflare のアカウントで共有**しています。`step` と `crm` は Worker の「カスタムドメイン」で、その名前の DNS レコードは Cloudflare が自動で作ります。**DNS の画面で `step` と `crm` のレコードを手で消したり、別の行き先に変えたりしないでください。** LINE の受け口も入会 QR も止まります。反対に、ゾーン全体にかかる設定（WAF・リダイレクト・キャッシュなどのルール）をホームページのために足すと、`step` にも効くことがあります。ルールの条件に、対象のホスト名を必ず入れてください。ネームサーバーやゾーンを別のアカウントに移すときは、先にアンカレ・ステップへの影響を確かめます。

正しい URL は `https://step.anchorage.asia` です。`crm` は step へ 301 で転送し、`/webhook` だけは転送せずに受け付けます。`https://anchorage-line-crm.….workers.dev` も開いたままです（`wrangler.toml` の `workers_dev = true`）。

## 2. 無料枠の上限

| サービス | 上限 | 超えると | 今の目安 |
|---|---|---|---|
| Workers | 100,000 リクエスト/日、1 回の CPU 10 ミリ秒 | エラーを返す | LINE の受信 1 回・画面の表示 1 回・画像 1 枚が、それぞれ 1 リクエスト |
| D1 読み取り | **5,000,000 行/日** | **その日の問い合わせがすべて失敗する** | トーク全体を数えると、1 回で約 45 万行 |
| D1 書き込み | **100,000 行/日** | 同じ | 履歴の取り込みは 1 日 6 万行までにしてある（`src/importer.js` の `DAILY_ROWS`） |
| D1 の大きさ | 1 つ 500 MB（アカウント合計 5 GB） | 書き込めない | 約 140 MB（12/29、取り込み 93% の時点） |
| R2 | 保存 10 GB・月、書き込みなど 100 万回/月、読み取りなど 1,000 万回/月 | 超えた分に料金がかかる（止まらない） | 転送量は無料 |

- **D1 の 1 日の枠は、日本時間の朝 9 時（UTC 0 時）に戻ります。** 枠を使い切ると、9 時まで管理画面・自動返信・配信がすべて止まります。CRM だけでなく、同じアカウントのほかの D1 も同じ枠を使います
- 枠に達すると、Cloudflare からメールが届きます
- 上限の確かめ方：Cloudflare の画面の「Storage & Databases → D1 → anchorage-line-crm → Metrics」で、読み取りと書き込みの行数を見ます
- 続けて足りなくなるときは、Workers Paid（月 5 ドルから）に上げると、1 日ごとの枠がなくなります。**上げるかどうかは Ryota が決めます**

### 枠を守るために
- トーク全体を数える SQL（`SELECT COUNT(*) FROM messages`）は、くり返し流さない
- 切替当日（1/6）は、友だち・トークの取り込みで書き込みが増えます。9 時を過ぎてから大きな取り込みを始めます
- 大きな一斉配信と、大きな取り込みを、同じ日に重ねない

## 3. 秘密情報（secret）

値は Cloudflare にだけあり、画面でもコマンドでも読み出せません。リポジトリ・チャット・PR に書きません。

| 名前 | 中身 | 無い・まちがっていると |
|---|---|---|
| `LINE_CHANNEL_SECRET` | Messaging API のチャネルシークレット | 受信がすべて 401 になる |
| `LINE_CHANNEL_ACCESS_TOKEN` | Messaging API のアクセストークン | 送信できない |
| `ADMIN_PASSWORD` | オーナーのパスワード | 管理画面に入れない |
| `LINE_LOGIN_CHANNEL_ID`・`LINE_LOGIN_CHANNEL_SECRET` | 流入リンク用の LINE ログイン | 流入リンクでタグが付かない（友だち追加はできる） |

- 名前だけを見る：`npx wrangler secret list`
- 変える：`npx wrangler secret put <名前>`（Ryota の許可のあと。登録するとすぐに新しい版が本番になる）
- **1/6 の切替では、LINE の 2 つをテスト用から本番用に変えます**（`docs/cutover-guide.md`）。LINE ログインの 2 つは切替のあとでかまいません（`docs/inflow-setup.md`）

## 4. D1（データベース）

- **表の変更**（`migrations/`）は、1 つずつ `npx wrangler d1 execute anchorage-line-crm --remote --file=migrations/…` で流します。どこまで流したかの自動の記録は無いので、流したら `progress.md` に書きます。`ALTER TABLE` を含むものを 2 回流しません
- 順番は「表の変更 → `npm run deploy`」です
- **まちがえて消した・壊したとき**：Time Travel で、過去 **7 日以内**（無料プラン）の好きな時点に戻す機能があります。ただし、**この文書に、全体を戻してそのまま再開する手順はありません。** データベース全体が戻るので、送信済みの記録・止めたシナリオ・使用済みのクーポン・計測つきのリンク・スタッフのログイン・停止のスイッチまで前の状態になり、同じメッセージがもう一度届く、使ったクーポンがまた使える、といったことが起きるためです
  - **ふだんは、全体を戻しません。** 壊れた行だけを、Claude が写しや控えと比べて直します（本番への書き込みなので、毎回 Ryota の許可のあと）
  - **気づいたら、まず**管理画面で「配信をすべて止める」を押す（すでに「停止中」なら、何も押さない）。気づいた時刻と、したことを控えて、Claude に伝える。それ以上は操作しない
  - **切替（1/6 朝）の前は、本番 @anchoragekick の Webhook の URL も「Webhookの利用」も触りません**（まだプロラインにつながっています）
  - **全体を戻すのは最後の手段です。** 決めるのは Ryota です。戻す前に、次をすべて満たします
    - 送る・書きかえる入口をすべて閉じる：定期実行、CRM がつながっているチャネルの Webhook、管理画面（全員に閉じてもらう）、公開のリンク（`/l/`・`/f/`・`/c/`）。今は入口をまとめて閉じる機能が無いので、閉じ方もその場の計画に書く
    - 動いている送信が終わってから、今の状態の写しを `import-data/` に残す（`npx wrangler d1 export … --remote`。お客様の情報が入る。コミットしない）
    - その日の状態に合わせた照合の計画を作る。対象は、シナリオの登録、一斉配信（本文・宛先・リンク・クリック）、1 人あての予約返信、クーポン、タグとブロック、スタッフ
    - 切替・`migrations/` の変更・secret や権限の変更を**またぐ時点には戻さない**
    - **戻したあとは、配信も Webhook も止めたままにする。** 照合が終わり、Ryota が再開を許可するまで、どれも動かさない
  - 照合用の SQL と、入口をまとめて閉じる機能は、切替のあとの作業にします（`docs/roadmap-post-cutover.md`）
- 7 日より前には戻せません。長く残したい写しが要るかは、切替のあとに決めます（`docs/roadmap-post-cutover.md`）

## 5. 定期実行（5 分おき）

1 回ごとに、次の順に動きます。前の仕事が多いと、後ろは次の回に回ります。

1. 時刻になった 1 人あての予約返信を送る
2. シナリオの次の通を送る
3. 時刻になった一斉配信を始め、続きを送る
4. 余裕があれば、トーク履歴の取り込みを 1 ファイル進める

これとは別に、管理画面のログイン失敗の古い記録を消します。

- 動いているかは「Workers & Pages → anchorage-line-crm → Settings → Triggers」の「Cron Events」で見ます
- 止まって見えるときは、先に D1 の枠を使い切っていないか確かめます
- 予約返信が多く重なると後ろが遅れる問題は、STEP-013 として切替後に直します

## 6. R2（画像・動画）

- `/media/ファイル名` は、まず R2 を見て、無ければプロラインの保存先から取ってきて R2 に入れます。**プロラインを解約すると後半は使えなくなる見込み**なので、解約の前に、管理画面「画像・動画」の「プロラインからまとめてコピー」を済ませます（README の解約ゲート 3）
- `/media/…` の画像は、URL を知っていれば誰でも見られます。お客様の個人情報が写った画像を、配信や返信に使わないでください
- お客様から届いた画像は、管理画面（ログインが必要）からだけ見られます

## 7. 反映（deploy）と戻し方

1. PC の作業フォルダを `origin/main` と同じ版にする（`git status` と `git log -1` で確かめる）。**PC の `main` は 12/22 の時点で古いままでした。古い版から deploy しない**
2. `npm test` が通ることを確かめる
3. Ryota の許可のあと、`npm run deploy`
4. `https://step.anchorage.asia/admin` を開いて確かめる

戻すときは「Deployments」で前の版を選べますが、**`ec713b1` より前には戻しません**（返信の添付が落ちるため。`docs/deploy-step-014.md`）。版を戻しても、データベースは戻りません。

## 8. 困ったとき

| 起きたこと | 最初に見るところ |
|---|---|
| 自動返信も管理画面も止まった | D1 の枠（2）。使い切っていれば、朝 9 時に戻る |
| 自動返信だけが止まった | LINE Developers の Webhook の「検証」。401 なら `LINE_CHANNEL_SECRET` |
| 管理画面に入れない | 同じ接続元で 15 分以内に 10 回まちがえると、**最初の失敗から 15 分**たつまで入れない。待っても入れないときは `docs/cutover-guide.md` |
| 配信だけが来ない | cron（5）、LINE の通数の残り（管理画面の「集計」） |
| 直らない・二重に届く | まず管理画面の「設定」で「配信をすべて止める」。そのあとは時期で変わる。**切替（1/6）の前**：本番の Webhook は変えない（まだプロラインにつながっている）。**切替のあと、解約まで**：Ryota が決めて、`docs/webhook-failover.md` で 15 分で戻す。**解約のあと**：プロラインには戻せないので、直した版を出す |

エラーの中身は、PC の `npx wrangler tail` で見られます。お客様の情報が出ることがあるので、出力をリポジトリや PR に貼りません。

## 9. 管理画面の守りを強くする案（提案だけ。まだ何もしていない）

今の守りは、Basic 認証（ログイン ID とパスワード）、同じ接続元の 15 分に 10 回のまちがいでの停止、HTTPS です。足すなら次の順をすすめます。

| 案 | 内容 | 費用 | 注意 |
|---|---|---|---|
| **A. Cloudflare Access を `/admin` にかける（おすすめ）** | 許可したメールアドレスの人だけが、管理画面のログインまで進める。パスワードが漏れても入れない | Zero Trust Free は 50 人まで 0 円（申し込みに支払い方法の登録が要る） | **`/admin` だけにかける。** Worker 全体にかけると、LINE の受け口・入会 QR・クーポン・画像が止まる。`workers.dev` からも `/admin` が開くので、そちらも閉じる（下の B）。スタッフ全員のメールアドレスが要る |
| B. `workers.dev` を閉じる | `wrangler.toml` の `workers_dev` を `false` にし、プレビュー URL も切る | 0 円 | 使っている場所が無いことを確かめてから |
| C. WAF の回数制限 | `/admin` への連続アクセスを、IP ごとに止める | 無料プランは 1 本だけ、10 秒の間の回数で 10 秒止める | 今の「15 分に 10 回」のほうが強いので、効果は小さい |
| D. 接続元の IP を限る | 店舗の IP だけを許可 | 0 円 | スマホから使えなくなるので、すすめない |

**すすめ方の案**：切替の前後は変えず、1/13 の解約が終わって落ち着いてから、A と B を同じ作業で行います。先にオーナーだけで試し、Webhook・`/j/`・`/c/`・`/media/` がログインなしで開くことを確かめてから、スタッフに広げます。Access を使うかどうか、許可するメールアドレスは Ryota が決めます。

## 出典（2026-12-29 に確認）
- Workers の上限と料金：https://developers.cloudflare.com/workers/platform/limits/ 、https://developers.cloudflare.com/workers/platform/pricing/
- D1 の上限と料金：https://developers.cloudflare.com/d1/platform/limits/ 、https://developers.cloudflare.com/d1/platform/pricing/
- D1 の枠を超えると失敗する（2026-09-01 から）：https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/
- D1 Time Travel：https://developers.cloudflare.com/d1/reference/time-travel/
- R2 の料金：https://developers.cloudflare.com/r2/pricing/
- Access をパスにかける：https://developers.cloudflare.com/workers/configuration/cloudflare-access/ 、Zero Trust の始め方：https://developers.cloudflare.com/cloudflare-one/setup/
- WAF の回数制限：https://developers.cloudflare.com/waf/rate-limiting-rules/
