---
description: 1 つの作業 ID の Codex レビューの往復。Claude が信頼済みランチャーで Codex を起動し（最大 3 往復・1 つの ID につき 4 回まで）、指摘を直し、必ず持ち主に返す。
argument-hint: <作業ID> [--base <branch>]
---

作業 ID **$ARGUMENTS**（1 つだけ）の Codex レビューの往復をする。役割と制限は `AGENTS.md`・`CLAUDE.md`。元の仕組みは `yamuay/anchorage-smash-studio` の `/team-cycle`。

**この中から Grok には何も送らない。** Grok の批評は `/concept-brief` の任意の手順で、Codex のレビューの代わりにはならない。

**独立性の限界（レビューの記録に毎回書く）:** (1) Codex が設計の下書きも書いた同じモデルのことがある、(2) プロンプトは Claude が書く、(3) 読み取り専用でもディスク上のメモは読める。だから「Codex のレビュー」であって、完全に独立したレビューではない。人による受け入れ（LINE で実際に触る確認）の代わりにもならない。

**持ち主に返すとき（どの終わり方でも、実際の状態 PASS / FAIL / STOPPED / NOT RUN で）:** 試行の番号、レビューした SHA または差分の SHA-256、判定、残っている指摘、レビューを通していない Claude の修正、テストの結果、使った Codex の回数（n/4）、残りの手順（PR は Claude が作る。マージ・本番への反映・受け入れは人）。

## 0. 事前確認（1 つでも満たさなければ NOT RUN で返す）
- `git branch --show-current` が作業ブランチ（`main` や切り離された HEAD ではない）。作業ツリーの状態と基点（既定は `main`）を記録する。
- この ID の実装があり、`npm test` が通る。通らなければ FAIL。先に直す。
- 同じ ID・同じファイルを、ほかの AI が触っていない。自分が触っていないファイルが変わっていたら止まる。

## 1. レビューの 1 往復（最大 3 往復、1 つの ID につき Codex の起動は失敗も含めて 4 回まで）
1. **起動の前に予約する。** `progress.md` のこの ID の Codex の記録を読む。試行の番号は `<ID>-A<n>`。失敗・上限・引数の誤りも 1 回と数える。`n > 4` なら止めて返す。そうでなければ、起動の**前に** `<ID>-A<n>`、時刻、レビューの対象とその SHA-256、「起動中」を追記する。ランチャーも `%LOCALAPPDATA%\anchorage-line-crm\codex-reservations\<ID>-A<n>.reserved` を排他的に作るので、同じ番号は 2 回動かない。
2. **前のスナップショット**（スクラッチの場所に置き、リポジトリには置かない）: `git rev-parse HEAD`、`git status --porcelain=v1 -uall`、追跡中・未追跡のファイルすべての SHA-256。
3. **信頼済みのランチャーでだけ起動する**（guard は `codex` の直接起動を止める）:
   ```
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-codex-review.ps1 -FeatureId <ID> -Attempt <n> -PromptFile <スクラッチ>\codex_prompt_<ID>_A<n>.txt
   ```
   ランチャーは `gpt-6.2-sol`・reasoning effort `medium`（このレビューのときだけ `-c` で指定。ユーザー側の設定は変えない）、`-s read-only`、`--ephemeral`、プロンプトは標準入力、結果はリポジトリの外の新しいフォルダ、`CODEX_HOME` なし、ユーザー側の MCP は止める（読めなければ起動しない）。終わると JSON の要約（終了コード・SHA-256・足りないファイル）を出す。
   **レビューの対象.** 1 往復目はコミット済みの `git diff <base>...<sha>`。Claude が直したあとの往復では、直した分そのものをレビューする（コミットして新しい SHA にするか、`git diff --binary <sha>` をスクラッチにパッチとして書き、その SHA-256 を記録する）。Codex には、レビューした対象の SHA-256 を 1 行目に書かせ、記録と合わなければ NOT RUN。
   プロンプト（スクラッチに置く）に書くもの: 作業 ID、対象（コミットの範囲かパッチ）とその SHA-256、ルール（`AGENTS.md`・`CLAUDE.md`・`README.md`）、`AGENTS.md`「レビューで見ること」の重点、「ファイルを作らない・変えない・消さない」、出力の書式（重さ P0/P1/P2・ファイル:行・問題・再現・直し方・判定 PASS/FAIL・確かめたことと推測の区別）。軽く済ませるため、**差分と、差分が変えるファイルだけ**を見るように書く。設計の下書き・Claude の考え・progress.md の主張は渡さない。秘密情報やお客様の情報をプロンプトに入れない。
4. **後のスナップショット**（同じ内容）。違いがあれば境界違反: 手順 5 で証拠を残してから止めて返す。
5. **毎回の締め（失敗・上限・境界違反・JSON が出なかったときも）:** 結果・stdout・stderr を書き換えずに `review_feedback/<ID>_A<n>_codex.md` / `_stdout.log` / `_stderr.log` に写し、SHA-256（ランチャーの値と同じこと）、終了コード、レビューした SHA を `progress.md` と `review_feedback/latest.json`（source `codex-cli`、model、attempt、verdict、findings、hashes）に残す。Codex の文を書き換えたり弱めたりしない。失敗した回も同じように残し、その往復は NOT RUN。
6. **止める範囲:** 指摘、または自分がする修正が、本番への反映・本番 D1・秘密情報・`feature_list.json` の `passes`・`.claude/` の権限を広げる変更にかかわるなら、止めて返す。往復の中では直さない。
7. それ以外は、この ID の範囲で同じブランチで直し、`npm test`、`.claude/` を変えたなら `py -3 .claude/hooks/test_guard.py` を回す。
8. **判定は、レビューした SHA にだけ結びつく。** レビューのあとに少しでも変えたら「<sha> に対して PASS。そのあとの Claude の変更はレビューしていない」と書いて一覧にする。FAIL で往復と回数が残っていれば手順 1 へ。3 往復目のあと、または回数を使い切ったら止めて返す。

## 2. 持ち主に返す（必ず）
- `progress.md` の記録を更新する: 試行、SHA、判定、指摘の数、レビューしていない変更、テストの結果（PASS / FAIL / NOT RUN と証拠）、使った Codex の回数（n/4）、人が LINE で確かめる項目を 3〜5 個。
- 上の「持ち主に返すとき」を出す。`main` への push、PR のマージ、本番への反映、`passes:true` はしない。
