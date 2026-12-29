# STEP-014（返信・予約送信の添付）の本番反映の記録と、止め方

**もう本番に反映してあります。** 2026-12-22 に Ryota の許可で反映し、12/25 に Ryota が動作を確認しました。これからやり直す必要はありません。
migration 0012 は `ALTER TABLE` を含むため、**2 回流さないでください**。

## 今の状態（2026-12-29 に本番 D1 で確認）

| 確認 | 結果 |
|---|---|
| `scheduled_messages` に `media` の列がある（migration 0012） | PASS |
| `flags` の表がある | PASS |
| `flags.reply_media` が `on`（端末から選ぶ添付を使える） | PASS |
| 反映した版 | `main` の `ec713b1`（12/22 の記録） |
| 本番アカウント @anchoragekick での送信 | NOT RUN（切替前なので、まだできない） |

確かめ直すとき（読むだけ）。Cloudflare の画面の「Storage & Databases → D1 → anchorage-line-crm → Console」に貼ります。

```sql
SELECT (SELECT COUNT(*) FROM pragma_table_info('scheduled_messages') WHERE name='media') AS media_column,
       (SELECT value FROM flags WHERE name='reply_media') AS reply_media;
```

`media_column` が 1、`reply_media` が `on` なら、使える状態です。

## 切替後に確かめること（Ryota）

- [ ] 管理画面で自分を開き、画像 1 枚を付けて返信すると、LINE で開ける
- [ ] 動画（MP4）を付けた予約送信が、時刻に届く

## 問題が出たときの止め方（本番 D1 への書き込み。Ryota が実行するか、許可してから）

```sql
INSERT INTO flags (name,value) VALUES ('reply_media','off') ON CONFLICT(name) DO UPDATE SET value='off';
```

- デプロイは要らず、すぐに効きます。友だちの画面に「画像・動画の添付は、いま止めています」と出れば止まっています
- 止まるのは新しい添付だけです。本文の返信と、予約ずみの添付はそのまま送られます
- 使えるように戻すときは、`'off'` を 2 か所とも `'on'` にして流します
- **`ec713b1` より前の版には戻さないでください。** 前の版は予約の添付を扱えず、本文だけが届くか、何も届かずに「送信済み」になります。直した版を出します
- **切替（1/6）のあとは、「配信をすべて止める」がある版（STEP-016）より前にも、最後に secret を登録したときの版より前にも戻しません（版には secret も含まれる。`docs/cloudflare-operations.md` の 7）。** 前の版は停止のスイッチを見ないので、「停止中」のつもりでも配信が動き、プロラインと二重に届くおそれがあります。戻せる版が無いときは、停止中のまま直した版を出します

## 反映したときの手順（記録）

1. migration 0012 を本番 D1 に 1 回だけ流し、列と表ができたのを確かめる
2. デプロイする（この時点では添付は止まっている）
3. 前の版の定期実行が終わるまで **20 分待つ**（前の版が添付のある予約を取ると、添付が落ちるため）
4. `flags.reply_media` を `on` にする

まっさらな環境に入れるときの手順は、README「返信・予約送信の添付」にあります。
