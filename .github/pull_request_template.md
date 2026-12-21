## 目的と範囲

- 作業 ID:
- 問題と変更後の動作:
- 変えないもの / 本番・切り替え（2027-01-06）への影響:

## 検証

実行したものだけ PASS / FAIL を記入。未実施は NOT RUN と理由を残す。

| 確認 | 結果 | コマンド・操作 / 証拠 / 対象バージョン |
|---|---|---|
| `npm test` | NOT RUN | |
| guard のテスト（`.claude/` を変えたとき） | NOT RUN | |
| テスト用アカウント「アンカレッジ大橋駅前」で LINE から操作 | NOT RUN | |
| 管理画面（/admin）で操作 | NOT RUN | |

## レビューと受入

- Codex レビュー（`/team-cycle` または `@codex review`）/ 対象 SHA / P0・P1 の解消根拠:
- Grok 批評（任意・実施時のみ。伏せた要約だけ）:
- 残る制限 / リスク / 戻し方:
- 人の受入（LINE で確認）: PENDING
- マージ: Claude が `docs/MERGE_PROCEDURE.md` に沿って行う / Claude の権限を広げる PR か（はい・いいえ。はいなら、マージする SHA を示した持ち主の確認: PENDING）
- 本番への反映（`npm run deploy`）: マージとは別に、持ち主の確認のあとで行う

`passes:true` は人の確認のあとだけ。レビューの PASS と受け入れは別。
