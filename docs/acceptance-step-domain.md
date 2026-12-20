# 受け入れ確認：step.anchorage.asia への移行（作業ID STEP-001）

正URL：`https://step.anchorage.asia`／旧URL：`https://crm.anchorage.asia`（301で転送）

## 変更内容
- `wrangler.toml`：Workers カスタムドメインに `step.anchorage.asia` を追加（デプロイ時に Cloudflare が DNS レコードと証明書を自動で作る）。`crm.anchorage.asia` は残す。`PUBLIC_URL` を step に変更。`LEGACY_HOSTS = "crm.anchorage.asia"` を追加。
- `src/index.js`：旧ホストへのリクエストは step の同じパス・クエリへ **301**。ただし `/webhook` は転送しない（LINE プラットフォームは Webhook のリダイレクトを追わないため。テスト用チャネルの Webhook を step に変えるまで止めないための措置）。`/` は `/admin` へ **302**。
- `src/broadcast-page.js`：計測URLの説明文のホストを `PUBLIC_URL` から作る（G7）。
- docs・スクリプトの URL を step に置換。

## URL の置換漏れリスト（grep 結果）
`grep -rn "crm\.anchorage\.asia"` の残り（すべて意図的に残しているもの）：

| 場所 | 理由 |
|---|---|
| `wrangler.toml` routes / `LEGACY_HOSTS` | 旧URLを転送用に受け続けるため |
| `src/index.js` コメント | 説明 |
| `test/domain.test.js` | 転送のテスト |

コードの中で URL を組み立てる箇所は、すべて `env.PUBLIC_URL`（`src/engine.js` の `publicUrl`、`src/admin.js` 入会QR、`src/extra-pages.js` リンク一覧、`src/links.js` 計測URL、`src/broadcast.js` メディアURL）を使っており、ホストの直書きはありません。LIFF は使っていません。

**デプロイ前に送ったもの**（旧URL入り）：配信済みメッセージ内のクーポン・画像・計測リンク（`https://crm.anchorage.asia/c/…`、`/media/…`、`/l/…`）は、301 で step に転送されるので引き続き開けます。

## 受け入れチェック（人が確認。PASS / FAIL / NOT RUN）

| # | 確認 | 手順 | 結果 |
|---|---|---|---|
| 1 | step が解決する | `https://step.anchorage.asia/admin` を開くと `ANCHORAGE STEP` のログインが出る | PASS（12/20 401と証明書を確認） |
| 2 | crm → step 301 | `curl -sI https://crm.anchorage.asia/admin/stats?x=1` が `301` と `location: https://step.anchorage.asia/admin/stats?x=1` | PASS（12/20 `/admin?x=1` で確認） |
| 3 | `/` → `/admin` | `curl -sI https://step.anchorage.asia/` が `302` `location: …/admin` | PASS（12/20） |
| 4 | 旧URLの Webhook が動く | 切替前：テスト用LINEで「こんにちは」→自動返信が届く | NOT RUN |
| 5 | Webhook を step で検証 | LINE Developers（テスト用チャネル）で Webhook URL を `https://step.anchorage.asia/webhook` にして「検証」→成功。「こんにちは」→自動返信 | PASS（12/20 13:26 受信・記録・自動返信の受付。「検証」ボタンの結果は未確認） |
| 6 | 新しく送るURLが step | テスト用LINEで `#無料体験クーポン` → クーポンURLが `https://step.anchorage.asia/c/…` | NOT RUN |
| 7 | 既存のホームページに影響なし | `https://www.anchorage.asia` が通常どおり表示 | PASS（12/20 200を確認） |

## 機能の受け入れ（必須項目と追加機能）

| 確認 | 結果 |
|---|---|
| シナリオを1本編集して保存し、管理者にテスト送信 | PASS（12/20 17:05 「あいさつ」を保存、17秒後のテスト送信が成功1・失敗0） |
| IF-THENルール：ボタン → タグ1本 | PASS（12/20 15:37 ルールが1回動作、エラー0。テスト用のタグとルールは削除済み） |
| 友だち詳細のクーポン欄 | 表示はオーナーが確認（12/20）。「使用済みにする」は NOT RUN |
| 流入リンク1本 → 自動タグ | PASS（12/20 20:48 `metahkt1` を実機で開き、タグ `流入_Meta博多` が付いた。登録済みの友だちで確認。新しく友だち追加する人は NOT RUN） |

自動テスト：`node --test test/*.test.js`（転送・Webhook非転送・`/`→`/admin` を `test/domain.test.js` で確認）。

## 戻し方
`wrangler.toml` の `PUBLIC_URL` を crm に戻して再デプロイ（`LEGACY_HOSTS` を空に）。step のカスタムドメインは残しても害はありません。LINE の Webhook を step にしていた場合は crm に戻します（どちらでも動きます）。
