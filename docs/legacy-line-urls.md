# プロラインの URL の棚卸しと、正しい URL（Ryota の貼り替え用）

プロラインを解約すると、プロラインの URL は使えなくなります。掲示物・SNS・広告の貼り替えは Ryota が行います。Claude は一覧と正しい URL の表までで、サイトや広告は変えません。

## 1. 見つけたら貼り替える URL

次の文字を含むものは、プロラインの URL です。

| 含まれる文字 | 何の URL か |
|---|---|
| `autosns.jp`、`autosns.app` | 友だち追加、シナリオ登録、入会申込、フォーム |
| `liff.line.me` | プロラインの画面や、プロラインを通すリンク（LIFF） |
| `fv5imds2.` | プロラインが使うドメイン（Ryota の依頼にあった文字。調べた範囲では 1 件も無く、用途は未確認） |
| `proline.blog` | プロラインのページ |

`liff.line.me` は、ほかのサービスも使います。開いてプロラインの画面が出るか、`r=` の後ろに行き先が付いていれば、プロラインのものです。

## 2. 正しい URL

| 使う場所 | 正しい URL |
|---|---|
| 入会申込の QR（大橋） | `https://step.anchorage.asia/j/ohashi` |
| 入会申込の QR（博多） | `https://step.anchorage.asia/j/hakata` |
| 入会申込の QR（荒江） | `https://step.anchorage.asia/j/arae` |
| 入会申込の QR（長浜） | `https://step.anchorage.asia/j/nagahama` |
| 友だち追加（一般） | `https://line.me/R/ti/p/%40anchoragekick` |
| 体験予約（大橋） | `https://select-type.com/rsv/?id=pn96vVsnvQc&c_id=111454` |
| 体験予約（博多） | `https://select-type.com/rsv/?id=pn96vVsnvQc&c_id=111336` |
| 体験予約（荒江） | `https://select-type.com/rsv/?id=pn96vVsnvQc&c_id=163791` |
| 体験予約（長浜） | `https://select-type.com/rsv/?id=pn96vVsnvQc&c_id=184020` |
| LINE の Webhook（Ryota が切替当日に変える） | `https://step.anchorage.asia/webhook` |
| 管理画面（スタッフ用） | `https://step.anchorage.asia/admin` |

- **入会 QR の掲示は、切替の当日（手順 8）に差し替えます。** 先に貼ると、切替までは申込に答えが返りません
- どこから来たかを数えたいときは、切替後に管理画面の「リンク」で置き場所ごとの URL を作れます
- 広告の流入リンク（`/f/…`）は、本番用の LINE ログインを作るまで使いません（`docs/inflow-setup.md`）

## 3. 調べた結果（2026-12-29）

### リポジトリ（`main` の `ec713b1`）

| 文字 | 件数 | 場所 |
|---|---|---|
| `autosns.jp` | 1 | `docs/cutover-guide.md`（確かめ方の説明） |
| `liff.line.me` | 2 | 同じ説明と、`scripts/setup-richmenus.mjs`（プロラインのリンクを直リンクに直す処理） |
| `autosns.app`、`fv5imds2.`、`proline.blog` | 0 | |

**お客様に届く文面・メニュー・画面に、プロラインの URL はありません**（`src/` は 0 件）。プロラインの画像の保存先（`autolinejp.s3…`）は `src/index.js` とスクリプトにありますが、コピー元としてだけ使い、お客様には見えません。

調べ方：`grep -rnE "autosns|liff\.line\.me|fv5imds2|proline\.blog" --exclude-dir=node_modules --exclude-dir=.git .`

### ホームページ（www.anchorage.asia）

サイトマップにある 1,034 ページの HTML を読みました（取得の失敗 0）。**プロラインの URL は 0 件です。**

| LINE 関係のリンク | ページ数 | 判断 |
|---|---|---|
| `https://line.me/R/ti/p/%40bqy7929t` | 1,034（全ページ） | LINE の友だち追加の URL。**開いて「キックボクシングジム アンカレッジ」が出るか確かめる**。出れば貼り替え不要 |
| `https://lin.ee/…`（店舗ページ・LP・クラス・お知らせ） | 16 | LINE 公式の短い URL。同じく、開いて本番アカウントが出るか確かめる |
| `http://accountpage.line.me/anchoragekick` | 229 | LINE の古いプロフィールページ。プロラインではない |
| `select-type.com/rsv/…` | 多数 | 体験予約。そのままでよい |

HTML に書かれたリンクだけを見ています。画像の中の QR、スクリプトがあとから出すもの、サイトマップに無いページは見ていません。

## 4. Ryota が確かめる場所（Claude からは見えないもの）

| 場所 | プロラインの URL があったか | 貼り替えた日 |
|---|---|---|
| 店舗の入会 QR（大橋） | | |
| 店舗の入会 QR（博多） | | |
| 店舗の入会 QR（荒江） | | |
| 店舗の入会 QR（長浜） | | |
| Instagram のプロフィール・ハイライト | | |
| Google マップ（4 店舗） | | |
| Meta 広告・Google 広告のリンク先 | | |
| X・YouTube・TikTok の説明欄 | | |
| チラシ・名刺・ポスター・看板の QR | | |
| メールの署名・自動返信（入会フォーム、Select Type） | | |
| LINE 公式アカウントのプロフィールのボタン | | |
