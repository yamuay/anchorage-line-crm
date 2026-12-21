#!/usr/bin/env python3
"""Regression tests for guard.py (generic harness template).

Run:  python .claude/hooks/test_guard.py   (Windows: py -3 .claude/hooks/test_guard.py)

The tests do not read the project's guard_config.json. They copy guard.py to a temporary folder
next to a fixed test configuration (frozen file docs/SPEC.md, acceptance flag `passes` in
feature_list.json, launcher-only tools codex and grok), so they pass in any project.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
_GUARD_DIR = tempfile.mkdtemp()
GUARD = os.path.join(_GUARD_DIR, "guard.py")
shutil.copyfile(os.path.join(HERE, "guard.py"), GUARD)
with open(os.path.join(_GUARD_DIR, "guard_config.json"), "w", encoding="utf-8") as _f:
    json.dump({
        "rules_doc": "CLAUDE.md",
        "protected_branches": ["main", "master"],
        "remote": "origin",
        "frozen_files": ["docs/SPEC.md"],
        "acceptance": {"file": "feature_list.json", "list_key": "items", "id_key": "id",
                       "flag_key": "passes"},
        "launcher_only_tools": {"codex": "Use the reviewed launcher.",
                                "grok": "Use the reviewed launcher."},
    }, _f)


def run(payload, project_dir=ROOT):
    env = dict(os.environ, CLAUDE_PROJECT_DIR=project_dir)
    p = subprocess.run(
        [sys.executable, GUARD], input=payload if isinstance(payload, str) else json.dumps(payload),
        capture_output=True, text=True, env=env,
    )
    return p.returncode


def sh(cmd, tool="Bash"):
    return {"tool_name": tool, "tool_input": {"command": cmd}}


fails = []


def check(name, got, want):
    ok = got == want
    print(("PASS" if ok else "FAIL"), name, "(exit=%s, want %s)" % (got, want))
    if not ok:
        fails.append(name)


# --- shell (guard v4, OPS-002 Codex R2): every case as (label, command, tool, expected exit).
# Since table D was revised (2026-11-22) Claude may commit/push on a feature branch, so these
# parsing cases run against a temporary repo on `main`, where every git write is still refused.
TMP_MAIN = tempfile.mkdtemp()
subprocess.run(["git", "-C", TMP_MAIN, "init", "-q", "-b", "main"], check=True)
TMP_FEAT = tempfile.mkdtemp()
subprocess.run(["git", "-C", TMP_FEAT, "init", "-q", "-b", "main"], check=True)
subprocess.run(["git", "-C", TMP_FEAT, "switch", "-q", "-c", "feat/x"], check=True)
SHELL_CASES = [
    ('block: git commit', 'git commit -m x', 'Bash', 2),
    ('block: git -C push', 'git -C . push origin x', 'Bash', 2),
    ('block: chained merge', 'git status && git merge foo', 'Bash', 2),
    ('block: git reset --hard', 'git reset --hard HEAD~1', 'Bash', 2),
    ('block: git checkout', 'git checkout main', 'Bash', 2),
    ('block: git branch new', 'git branch newone', 'Bash', 2),
    ('block: git tag', 'git tag v1', 'Bash', 2),
    ('block: gh pr merge (was: pr create)', 'gh pr merge 3 --title x', 'Bash', 2),
    ('block: gh pr merge', 'gh pr merge 3 --squash', 'Bash', 2),
    ('block: gh api POST', 'gh api repos/a/b/issues -X POST', 'Bash', 2),
    ('block: quoted subcommand', 'git "commit" -m x', 'Bash', 2),
    ('block: single-quoted subcommand', "git 'push' origin x", 'Bash', 2),
    ('block: split quotes', 'git comm""it -m x', 'Bash', 2),
    ('block: bash -c wrapper', 'bash -c "git commit -m x"', 'Bash', 2),
    ('block: cmd /c wrapper', 'cmd /c git commit -m x', 'Bash', 2),
    ('block: nested wrapper', 'bash -c "cmd /c git push"', 'Bash', 2),
    ('block: call operator', '& git commit -m x', 'Bash', 2),
    ('block: env assignment prefix', 'GIT_DIR=. git commit -m x', 'Bash', 2),
    ('block: env wrapper', 'env git push', 'Bash', 2),
    ('block: quoted git path with space', '"C:/Program Files/Git/cmd/git.exe" commit -m x', 'Bash', 2),
    ('block: gh via bash -c', 'bash -c "gh pr merge 3"', 'Bash', 2),
    ('block: powershell -Command wrapper', 'powershell -NoProfile -Command "git push"', 'Bash', 2),
    ('block: gh api implicit POST -f', 'gh api repos/example/repo/issues -f title=test', 'Bash', 2),
    ('block: gh api implicit POST -F', 'gh api repos/example/repo/issues -F title=test', 'Bash', 2),
    ('block: gh api implicit POST --raw-field', 'gh api repos/a/b/issues --raw-field title=test', 'Bash', 2),
    ('block: gh api implicit POST --field=', 'gh api repos/a/b/issues --field=title=test', 'Bash', 2),
    ('block: gh api attached -ftitle=x', 'gh api repos/a/b/issues -ftitle=x', 'Bash', 2),
    ('block: gh api --input', 'gh api repos/a/b/issues --input body.json', 'Bash', 2),
    ('block: gh api -XPOST', 'gh api repos/a/b/issues -XPOST', 'Bash', 2),
    ('block: gh api --method=DELETE', 'gh api repos/a/b/issues/1 --method=DELETE', 'Bash', 2),
    ('block: gh api PATCH', 'gh api repos/a/b/issues/1 -X PATCH', 'Bash', 2),
    ('block: gh api graphql', 'gh api graphql -f query=mutation', 'Bash', 2),
    ('block: gh api graphql, bare', 'gh api graphql', 'Bash', 2),
    ('block: gh api after other flags', 'gh api -H Accept:x repos/a/b/issues -f title=t', 'Bash', 2),
    ('block: PowerShell gh pr merge (was: pr create)', 'gh pr merge 3', 'PowerShell', 2),
    ('allow: git status', 'git status --short', 'Bash', 0),
    ('allow: git log --grep=commit', 'git log --grep=commit', 'Bash', 0),
    ('allow: git diff', 'git diff main...HEAD --stat', 'Bash', 0),
    ('allow: git branch --show-current', 'git branch --show-current', 'Bash', 0),
    ('allow: echo mentioning git commit', 'echo "do not run git commit here"', 'Bash', 0),
    ('allow: gh pr view', 'gh pr view 1', 'Bash', 0),
    ('allow: gh api GET', 'gh api repos/a/b/pulls/1', 'Bash', 0),
    ('allow: gh api explicit GET', 'gh api repos/a/b/issues -X GET', 'Bash', 0),
    ('allow: gh api explicit GET with query field', 'gh api repos/a/b/issues -X GET -f state=open', 'Bash', 0),
    ('allow: gh api with jq/header flags', 'gh api repos/a/b/pulls/1 -H Accept:x -q .title', 'Bash', 0),
    ('allow: rojo build', 'rojo build -o build/x.rbxl', 'Bash', 0),
    ('allow: echo with quoted git commit', 'echo "git commit and git push"', 'Bash', 0),
    ('allow: grep for git commit text', 'grep -rn "git commit" docs', 'Bash', 0),
    ('allow: bash -c harmless', 'bash -c "git status"', 'Bash', 0),
    ('allow: commit message mentioning push', 'git log -1 --format="%s push"', 'Bash', 0),
    ('allow: quoted git path, read-only', '"C:/Program Files/Git/cmd/git.exe" status', 'Bash', 0),
    ('block: codex bypass sandbox', 'codex exec -s read-only --dangerously-bypass-approvals-and-sandbox review --uncommitted', 'Bash', 2),
    ('block: codex review bypass', 'codex exec review --dangerously-bypass-approvals-and-sandbox', 'Bash', 2),
    ('block: codex exec without sandbox', 'codex exec review --uncommitted', 'Bash', 2),
    ('block: codex top-level review without sandbox', 'codex review --uncommitted', 'Bash', 2),
    ('block: codex workspace-write', 'codex exec -s workspace-write review --uncommitted', 'Bash', 2),
    ('block: codex --sandbox=danger', 'codex exec --sandbox=danger-full-access review', 'Bash', 2),
    ('block: codex read-only then overridden', 'codex exec -s read-only -s workspace-write review', 'Bash', 2),
    ('block: codex -c sandbox override', 'codex exec -s read-only -c sandbox_mode=danger-full-access review', 'Bash', 2),
    ('block: codex --full-auto', 'codex exec --full-auto -s read-only fix', 'Bash', 2),
    ('block: codex --approve-for-me', 'codex exec -s read-only --approve-for-me review', 'Bash', 2),
    ('block: codex --trust', 'codex exec -s read-only --trust review', 'Bash', 2),
    ('block: codex apply', 'codex apply', 'Bash', 2),
    ('block: codex interactive', 'codex "fix the bug"', 'Bash', 2),
    ('block: codex plain exec without sandbox, stdin prompt', 'codex exec --ephemeral -o x.md - < C:/tmp/p.txt', 'Bash', 2),
    ('block: codex quoted path no sandbox', '& "C:/Users/someone/.cursor/extensions/openai.chatgpt/bin/windows-x86_64/codex.exe" exec review --uncommitted', 'Bash', 2),
    ('block: codex via powershell wrapper', 'powershell -Command "codex exec review --uncommitted"', 'Bash', 2),
    ('block: grok always-approve', 'grok -p "x" --always-approve', 'Bash', 2),
    ('block: grok interactive', 'grok', 'Bash', 2),
    ('block: grok bypass mode', 'grok -p "x" --permission-mode bypassPermissions', 'Bash', 2),
    ('block: grok acceptEdits mode', 'grok -p "x" --permission-mode=acceptEdits', 'Bash', 2),
    ('block: grok --allow grant', 'grok -p "x" --allow Bash', 'Bash', 2),
    ('block: grok agent subcommand', 'grok agent run', 'Bash', 2),
    ('block: grok worktree', 'grok -p "x" -w', 'Bash', 2),
    ('block: grok resume', 'grok -r', 'Bash', 2),
    ('block: codex exec read-only, -o, stdin [v4: direct launch refused]', 'codex exec -s read-only --ephemeral -o review_feedback/x.md - < C:/tmp/p.txt', 'Bash', 2),
    ('block: codex exec --sandbox read-only [v4: direct launch refused]', 'codex exec --sandbox read-only --ephemeral -', 'Bash', 2),
    ('block: codex --sandbox=read-only [v4: direct launch refused]', 'codex exec --sandbox=read-only -', 'Bash', 2),
    ('block: codex quoted path read-only [v4: direct launch refused]', '& "C:/Users/someone/.cursor/extensions/openai.chatgpt/bin/windows-x86_64/codex.exe" exec -s read-only -', 'Bash', 2),
    ('block: codex --help [v4: direct launch refused]', 'codex exec review --help', 'Bash', 2),
    ('block: codex plain exec read-only, prompt on stdin [v4: direct launch refused]', 'codex exec -s read-only --ephemeral -o review_feedback/OPS-002_R1_codex.md - < C:/tmp/codex_prompt.txt', 'Bash', 2),
    ('block: codex plain exec read-only, quoted prompt [v4: direct launch refused]', 'codex exec --sandbox read-only "review git show abc123 against HANDOFF rules"', 'Bash', 2),
    ('allow: codex --version', 'codex --version', 'Bash', 0),
    ('block: grok single-turn [v4: direct launch refused]', 'GROK_CLAUDE_MCPS_ENABLED=false GROK_CURSOR_MCPS_ENABLED=false GROK_CODEX_MCPS_ENABLED=false grok -p "critique this summary" --output-format json --cwd C:/tmp/x --max-turns 1', 'Bash', 2),
    ('block: grok prompt file with deny [v4: direct launch refused]', 'GROK_CLAUDE_MCPS_ENABLED=false GROK_CURSOR_MCPS_ENABLED=false GROK_CODEX_MCPS_ENABLED=false grok --prompt-file C:/tmp/brief.txt --disallowed-tools Bash,Edit,Write --cwd C:/tmp/x --max-turns 1', 'Bash', 2),
    ('allow: grok --help', 'grok --help', 'Bash', 0),
    ('block: grok usage [v4: direct launch refused]', 'grok usage', 'Bash', 2),
    ('allow: echo mentioning codex bypass', 'echo "never use --dangerously-bypass-approvals-and-sandbox"', 'Bash', 0),
    ('block: codex bypass hidden behind -- "--help"', 'codex exec --dangerously-bypass-approvals-and-sandbox -- "--help"', 'Bash', 2),
    ('block: codex no sandbox, help only after --', 'codex exec -- "--help"', 'Bash', 2),
    ('block: grok always-approve behind -- "--help"', 'grok --always-approve -- "--help"', 'Bash', 2),
    ('block: grok -p "--help" --always-approve', 'grok -p "--help" --always-approve', 'Bash', 2),
    ('block: grok -p "--help" bypass mode', 'grok -p "--help" --permission-mode bypassPermissions', 'Bash', 2),
    ('block: codex -c approval_policy quoted', 'codex exec -s read-only -c "approval_policy = \'never\'" -', 'Bash', 2),
    ('block: codex -c sandbox_mode quoted', 'codex exec -s read-only -c "sandbox_mode = \'danger-full-access\'" -', 'Bash', 2),
    ('block: codex -c permissions quoted', 'codex exec -s read-only -c "permissions = { filesystem = { \'/\' = \'write\' } }" -', 'Bash', 2),
    ('block: codex -c attached', 'codex exec -s read-only -csandbox_mode=danger-full-access -', 'Bash', 2),
    ('block: codex --config=', 'codex exec -s read-only --config=shell_environment_policy.inherit=all -', 'Bash', 2),
    ('block: codex --ignore-rules', 'codex exec -s read-only --ignore-rules -', 'Bash', 2),
    ('block: codex --profile', 'codex exec -s read-only --profile permissive -', 'Bash', 2),
    ('block: codex -p profile', 'codex exec -s read-only -p permissive -', 'Bash', 2),
    ('block: codex --enable', 'codex exec -s read-only --enable shell_tool -', 'Bash', 2),
    ('block: codex -a never', 'codex -a never exec -s read-only -', 'Bash', 2),
    ('block: codex --ask-for-approval=never', 'codex exec -s read-only --ask-for-approval=never -', 'Bash', 2),
    ('block: codex --remote', 'codex exec -s read-only --remote ws://x -', 'Bash', 2),
    ('block: grok -rLATEST attached', 'grok -p "summary" -rLATEST', 'Bash', 2),
    ('block: grok -wbranch attached', 'grok -p "summary" -wbranch', 'Bash', 2),
    ('block: grok --fork-session', 'grok -p "summary" --fork-session', 'Bash', 2),
    ('block: quoted bash.exe path wrapper', '"C:/Program Files/Git/bin/bash.exe" -c "codex exec --dangerously-bypass-approvals-and-sandbox x"', 'Bash', 2),
    ('block: echo & codex', 'echo ok & codex exec --dangerously-bypass-approvals-and-sandbox x', 'Bash', 2),
    ('block: (codex) subshell', '(codex exec --dangerously-bypass-approvals-and-sandbox x)', 'Bash', 2),
    ('block: < file codex', '< C:/tmp/p.txt codex exec --dangerously-bypass-approvals-and-sandbox', 'Bash', 2),
    ('block: <file attached codex', '<C:/tmp/p.txt codex exec review --uncommitted', 'Bash', 2),
    ('block: $(codex)', 'x=$(codex exec review --uncommitted)', 'Bash', 2),
    ('block: backtick codex', 'echo `codex exec review --uncommitted`', 'Bash', 2),
    ('block: second wrapper in one command', 'bash -c "git status"; bash -c "git push"', 'Bash', 2),
    ('block: echo & git commit', 'echo ok & git commit -m x', 'Bash', 2),
    ('block: (git push)', '(git push)', 'Bash', 2),
    ('block: { git push; }', '{ git push; }', 'Bash', 2),
    ('block: $(git commit)', 'echo $(git commit -m x)', 'Bash', 2),
    ('block: backtick git push', 'echo `git push`', 'Bash', 2),
    ('block: > out git push', '> out.txt git push', 'Bash', 2),
    ('block: 2>&1 then git push', 'git status 2>&1 && git push', 'Bash', 2),
    ('block: gh quoted header then implicit POST (OPS-001 R2)', 'gh api repos/example/repo/issues -H "Accept: application/vnd.github+json" -f title=test', 'Bash', 2),
    ('block: gh quoted header then explicit POST (OPS-001 R2)', 'gh api repos/example/repo/issues -H "Accept: application/vnd.github+json" -X POST', 'Bash', 2),
    ('block: (gh pr merge)', '(gh pr merge 3)', 'Bash', 2),
    ('allow: git status with 2>&1 pipe', 'git status --short 2>&1 | head -5', 'Bash', 0),
    ('allow: git log with 2>/dev/null', 'git log --oneline -3 2>/dev/null', 'Bash', 0),
    ('allow: git diff redirected to file', 'git diff > C:/tmp/d.patch', 'Bash', 0),
    ('allow: gh quoted header then explicit GET', 'gh api repos/example/repo/issues -H "Accept: application/vnd.github+json" -X GET', 'Bash', 0),
    ('block: codex team-cycle form with -m gpt-6.2-sol [v4: direct launch refused]', 'codex exec -m gpt-6.2-sol -s read-only --ephemeral -o review_feedback/x.md - < C:/tmp/codex_prompt.txt', 'Bash', 2),
    ('block: codex --model=gpt-6.2-sol [v4: direct launch refused]', 'codex exec --model=gpt-6.2-sol --sandbox read-only -', 'Bash', 2),
    ('block: codex intended team-cycle form [v4: direct launch refused]', 'codex exec -s read-only --ephemeral -o review_feedback/OPS-002_R1_codex.md - < C:/tmp/codex_prompt.txt', 'Bash', 2),
    ('block: codex intended form via full path, & operator [v4: direct launch refused]', '& "C:/Users/someone/.cursor/extensions/openai.chatgpt/bin/windows-x86_64/codex.exe" exec -s read-only --ephemeral -o x.md -', 'Bash', 2),
    ('block: codex quoted output path with space [v4: direct launch refused]', 'codex exec -s read-only -o "C:/tmp/review result.md" -', 'Bash', 2),
    ('block: codex prompt text mentioning bypass after -- [v4: direct launch refused]', 'codex exec -s read-only -- --dangerously-bypass-approvals-and-sandbox', 'Bash', 2),
    ('block: grok intended form [v4: direct launch refused]', 'GROK_CLAUDE_MCPS_ENABLED=false GROK_CURSOR_MCPS_ENABLED=false GROK_CODEX_MCPS_ENABLED=false grok -p "Critique this sanitized summary" --output-format json --cwd C:/tmp/empty_folder --max-turns 1', 'Bash', 2),
    ('allow: echo with & inside quotes', 'echo "a & git push"', 'Bash', 0),
    ('block: gh -R before verb', 'gh -R o/r pr merge 3 --squash', 'Bash', 2),
    ('block: gh -R between words', 'gh pr -R o/r merge 1', 'Bash', 2),
    ('block: gh --repo=', 'gh --repo=o/r pr merge 1', 'Bash', 2),
    ('block: gh --hostname api POST', 'gh --hostname ghe.example api repos/o/r/issues -X POST -f title=x', 'Bash', 2),
    ('block: gh alias', "gh alias set pm 'pr merge'", 'Bash', 2),
    ('block: env -i git push', 'env -i git push', 'Bash', 2),
    ('block: env -u NAME git push', 'env -u HOME git push', 'Bash', 2),
    ('block: command -p git commit', 'command -p git commit -m x', 'Bash', 2),
    ('block: time -p git push', 'time -p git push', 'Bash', 2),
    ('block: sudo -E git push', 'sudo -E git push', 'Bash', 2),
    ('block: sudo -u root git push', 'sudo -u root git push', 'Bash', 2),
    ("block: git $'push'", "git $'push'", 'Bash', 2),
    ('block: cmd /c git pu^sh', 'cmd /c git pu^sh', 'Bash', 2),
    ('block: PowerShell backtick escape', 'git pus`h', 'Bash', 2),
    ('block: powershell -EncodedCommand', 'powershell -EncodedCommand ZwBpAHQAIABwAHUAcwBoAA==', 'Bash', 2),
    ('block: pwsh -enc', 'pwsh -enc ZwBpAHQAIABwAHUAcwBoAA==', 'Bash', 2),
    ('block: powershell -ec after options', 'powershell -NoProfile -ec ZwBpAHQAIABwAHUAcwBoAA==', 'Bash', 2),
    ('block: cmd /s /c', 'cmd /s /c "git push"', 'Bash', 2),
    ('block: bash --login -c', 'bash --login -c "git push"', 'Bash', 2),
    ('block: powershell -ExecutionPolicy Bypass -Command', 'powershell -NoProfile -ExecutionPolicy Bypass -Command "git push"', 'Bash', 2),
    ('block: iex', 'iex "git push"', 'Bash', 2),
    ('block: Invoke-Expression codex', 'Invoke-Expression "codex exec review --uncommitted"', 'Bash', 2),
    ('block: bash line continuation', 'git \\\npush', 'Bash', 2),
    ('block: PowerShell line continuation', 'git `\npush', 'Bash', 2),
    ('block: git -c alias', 'git -c alias.x=push x', 'Bash', 2),
    ('block: git --config-env alias', 'git --config-env=alias.x=X x', 'Bash', 2),
    ('block: git config alias', 'git config alias.x push', 'Bash', 2),
    ('block: git update-ref', 'git update-ref refs/heads/main HEAD', 'Bash', 2),
    ('block: git symbolic-ref', 'git symbolic-ref HEAD refs/heads/x', 'Bash', 2),
    ('block: git worktree add', 'git worktree add C:/tmp/wt -b newbranch', 'Bash', 2),
    ('block: git subtree push', 'git subtree push --prefix=lib origin main', 'Bash', 2),
    ('block: git.cmd commit', 'git.cmd commit -m x', 'Bash', 2),
    ('block: GIT.EXE push', 'GIT.EXE push', 'Bash', 2),
    ('block: start /b git push', 'start /b git push', 'Bash', 2),
    ('block: Start-Process git push', 'Start-Process git -ArgumentList push', 'Bash', 2),
    ('block: Start-Process -FilePath git quoted args', 'Start-Process -FilePath git -ArgumentList "push origin x"', 'Bash', 2),
    ('block: codex top-level review', 'codex review -s read-only --uncommitted', 'Bash', 2),
    ('block: codex exec review', 'codex exec review --uncommitted -s read-only', 'Bash', 2),
    ('block: codex exec review, sandbox first', 'codex exec -s read-only review --uncommitted', 'Bash', 2),
    ('block: codex exec resume', 'codex exec -s read-only resume --last', 'Bash', 2),
    ('block: codex.cmd without sandbox', 'codex.cmd exec -', 'Bash', 2),
    ('block: grok --cwd repo, many turns', 'grok -p "paste of src" --cwd C:/repo --max-turns 20', 'Bash', 2),
    ('block: grok --prompt-json', 'grok --prompt-json C:/tmp/payload.json', 'Bash', 2),
    ('block: grok --sandbox off', 'grok -p "summary" --sandbox off --cwd C:/tmp/x --max-turns 1', 'Bash', 2),
    ('block: grok --agent', 'grok -p "summary" --agent coder --cwd C:/tmp/x --max-turns 1', 'Bash', 2),
    ('block: grok --add-dir', 'grok -p "summary" --add-dir . --cwd C:/tmp/x --max-turns 1', 'Bash', 2),
    ('block: grok without --cwd', 'grok -p "summary" --max-turns 1', 'Bash', 2),
    ('block: grok without --max-turns', 'grok -p "summary" --cwd C:/tmp/x', 'Bash', 2),
    ('block: grok --cwd is the repo', 'grok -p "summary" --cwd C:/repo --max-turns 1', 'Bash', 2),
    ('block: grok --cwd inside the repo', 'grok -p "summary" --cwd C:/repo/docs --max-turns 1', 'Bash', 2),
    ('block: grok without MCP env vars', 'grok -p "summary" --cwd C:/tmp/x --max-turns 1', 'Bash', 2),
    ('block: grok with only one MCP env var', 'GROK_CLAUDE_MCPS_ENABLED=false grok -p "summary" --cwd C:/tmp/x --max-turns 1', 'Bash', 2),
    ('block: grok -p --help hides missing cwd', 'grok -p "--help" --max-turns 1', 'Bash', 2),
    ('allow: intended: git status 2>&1 | head', 'git status --short 2>&1 | head', 'Bash', 0),
    ('allow: intended: gh api GET with quoted header', 'gh api repos/o/r/pulls/1 -H "Accept: x" -X GET', 'Bash', 0),
    ('block: intended: codex exec read-only stdin [v4: direct launch refused]', 'codex exec -s read-only --ephemeral -o out.md - < prompt.txt', 'Bash', 2),
    ('block: intended: team-cycle codex with model [v4: direct launch refused]', 'codex exec -m gpt-6.2-sol -s read-only --ephemeral -o review_feedback/x.md - < C:/tmp/p.txt', 'Bash', 2),
    ('block: intended: grok single-turn outside repo [v4: direct launch refused]', 'GROK_CLAUDE_MCPS_ENABLED=false GROK_CURSOR_MCPS_ENABLED=false GROK_CODEX_MCPS_ENABLED=false grok --prompt-file C:/Users/someone/AppData/Local/Temp/grok_empty/p.txt --output-format json --cwd C:/Users/someone/AppData/Local/Temp/grok_empty --disable-web-search --no-subagents --no-memory --max-turns 1', 'Bash', 2),
    ('block: grok via PowerShell env vars [v4: direct launch refused]', '$env:GROK_CLAUDE_MCPS_ENABLED="false"; $env:GROK_CURSOR_MCPS_ENABLED="false"; $env:GROK_CODEX_MCPS_ENABLED="false"; grok -p "summary" --cwd C:/tmp/x --max-turns 1', 'Bash', 2),
    ('allow: git worktree list', 'git worktree list', 'Bash', 0),
    ('allow: git config --get', 'git config --get user.name', 'Bash', 0),
    ('allow: gh pr view with -R', 'gh -R o/r pr view 1', 'Bash', 0),
    ('allow: grep for caret text', 'grep -n "^## " docs/SPEC.md', 'Bash', 0),
    ('allow: powershell -Command read-only', 'powershell -NoProfile -ExecutionPolicy Bypass -Command "git status"', 'Bash', 0),
    ('allow: start a non-git program', 'start /b notepad', 'Bash', 0),

    # --- OPS-002 Codex R2 (2026-11-22): reproduced by Claude before the v4 fix
    ("block: R2 git add", "git add -- HANDOFF.md", "Bash", 2),
    ("block: R2 git apply", "git apply sample.patch", "Bash", 2),
    ("allow: git fetch origin (2026-11-23, remote-tracking refs only)", "git fetch origin", "Bash", 0),
    ("block: git fetch refspec into main", "git fetch origin main:main", "Bash", 2),
    ("block: R2 git config write", "git config review.example true", "Bash", 2),
    ("block: R2 gh issue reopen", "gh issue reopen 1 -R example/example", "Bash", 2),
    ("block: R2 mid-word backslash", "git pu\\sh", "Bash", 2),
    ("block: R2 if body", "if git push; then :; fi", "Bash", 2),
    ("block: R2 for body", "for r in a; do git push; done", "Bash", 2),
    ("block: R2 attached redirect", "git>out.log push", "Bash", 2),
    ("block: R2 Start-Process array args", "Start-Process -FilePath git -ArgumentList @('push','origin','example')", "PowerShell", 2),
    ("block: R2 computed command name", "& ('co' + 'dex') resume --last", "PowerShell", 2),
    ("block: R2 existing git alias", "git review-write", "Bash", 2),
    ("block: R2 codex free prompt", 'codex exec -s read-only "review the pinned diff"', "Bash", 2),
    ("block: R2 codex -o in repo", "codex exec -s read-only --ephemeral -o review_feedback/example.md -", "Bash", 2),
    ("block: R2 CODEX_HOME", "CODEX_HOME=C:/Temp/review-home codex exec -s read-only -", "Bash", 2),
    ("block: R2 grok env printed only", "printf '%s\\n' 'GROK_CLAUDE_MCPS_ENABLED=false'; grok -p summary --cwd C:/Temp --max-turns 1", "Bash", 2),
    ("block: R2 grok falsehood", "GROK_CLAUDE_MCPS_ENABLED=falsehood grok -p summary --cwd C:/Temp --max-turns 1", "Bash", 2),
    ("block: R2 grok cwd .. after cd", "cd docs && grok -p summary --cwd .. --max-turns 1", "Bash", 2),
    ("block: R2 grok repo prompt file", "grok --prompt-file HANDOFF.md --cwd C:/Temp --max-turns 1", "Bash", 2),
    ("block: R2 Set-Content SPEC", "Set-Content docs/SPEC.md example", "PowerShell", 2),
    ("block: shell write feature_list.json", "echo x > feature_list.json", "Bash", 2),
    ("block: sed -i feature_list.json", "sed -i 's/false/true/' feature_list.json", "Bash", 2),
    ("block: variable command name", "$c = 'git'; $c push", "PowerShell", 2),
    ("block: & $var", "& $exe push", "PowerShell", 2),
    ("block: $x = git push", "$x = git push origin main", "PowerShell", 2),
    ("block: Invoke-Command git", "Invoke-Command { git push }", "PowerShell", 2),
    ("block: Set-Alias git", "Set-Alias gp git; gp push", "PowerShell", 2),
    ("block: eval git", "eval git push", "Bash", 2),
    ("block: git clone", "git clone https://example.com/x.git", "Bash", 2),
    ("block: git init", "git init", "Bash", 2),
    ("block: git rm", "git rm README.md", "Bash", 2),
    ("block: git gc", "git gc", "Bash", 2),
    ("block: git branch -d", "git branch -d old", "Bash", 2),
    ("block: git branch new name", "git branch newone main", "Bash", 2),
    ("block: git tag create", "git tag v1", "Bash", 2),
    ("block: git tag -d", "git tag -d v1", "Bash", 2),
    ("block: git remote add", "git remote add x https://e.com", "Bash", 2),
    ("block: git stash push", "git stash push", "Bash", 2),
    ("block: git config --add", "git config --add core.x y", "Bash", 2),
    ("block: gh pr checkout", "gh pr checkout 3", "Bash", 2),
    ("block: gh repo clone", "gh repo clone o/r", "Bash", 2),
    ("block: gh run rerun", "gh run rerun 1", "Bash", 2),
    ("block: gh secret set", "gh secret set X", "Bash", 2),
    ("block: direct codex help-looking prompt", "codex exec -- --help", "Bash", 2),
    # false positives found by Codex R2 + intended read-only commands
    ("allow: R2 git branch --contains HEAD", "git branch --contains HEAD", "Bash", 0),
    ("allow: R2 git tag --list", "git tag --list", "Bash", 0),
    ("allow: R2 echo quoted wrapper text", "echo 'bash -c git push'", "Bash", 0),
    ("allow: git tag -l pattern", "git tag -l 'v*'", "Bash", 0),
    ("allow: git branch --list pattern", "git branch --list 'feat/*'", "Bash", 0),
    ("allow: git branch -vv", "git branch -vv", "Bash", 0),
    ("allow: git remote -v", "git remote -v", "Bash", 0),
    ("allow: git stash list", "git stash list", "Bash", 0),
    ("allow: git config --get", "git config --get user.name", "Bash", 0),
    ("allow: git config --list --show-origin", "git config --list --show-origin", "Bash", 0),
    ("allow: git -C dir log", "git -C C:/x log --oneline -5", "Bash", 0),
    ("allow: git --no-pager diff", "git --no-pager diff --stat", "Bash", 0),
    ("allow: git ls-files untracked", "git ls-files --others --exclude-standard", "Bash", 0),
    ("allow: git rev-parse", "git rev-parse --abbrev-ref HEAD", "Bash", 0),
    ("allow: git show stat", "git show --stat HEAD", "Bash", 0),
    ("allow: git blame", "git blame -L 1,5 README.md", "Bash", 0),
    ("allow: git --version", "git --version", "Bash", 0),
    ("allow: gh pr list", "gh pr list --state all --limit 10", "Bash", 0),
    ("allow: gh -R pr view", "gh -R o/r pr view 1", "Bash", 0),
    ("allow: gh auth status", "gh auth status", "Bash", 0),
    ("allow: gh run list", "gh run list --limit 5", "Bash", 0),
    ("allow: codex --version", "codex --version", "Bash", 0),
    ("allow: grok --help", "grok --help", "Bash", 0),
    ("allow: trusted codex launcher", "powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-codex-review.ps1 -FeatureId OPS-002 -Attempt 4 -PromptFile C:/Temp/p.txt", "Bash", 0),
    ("allow: trusted grok launcher", "& .\\scripts\\run-grok-critique.ps1 -PromptFile C:\\Temp\\summary.md", "PowerShell", 0),
    ("allow: PowerShell foreach", "foreach ($f in 'a','b') { Write-Output $f }", "PowerShell", 0),
    ("allow: PowerShell assignment from git", "$h = git rev-parse HEAD", "PowerShell", 0),
    ("allow: read SPEC.md", "Get-Content docs/SPEC.md -TotalCount 5", "PowerShell", 0),
    ("allow: grep in feature_list", "grep -c passes feature_list.json", "Bash", 0),
    ("allow: echo text mentioning SPEC write", 'echo "never > docs/SPEC.md"', "Bash", 0),
    ("allow: cd && git status", "cd C:/x && git status --short", "Bash", 0),
    ("allow: python -c harmless", 'py -3 -c "print(1)"', "Bash", 0),
    # --- OPS-002-A4 (2026-11-22): reproduced by Claude, then fixed
    ("block: A4 git reflog expire", "git reflog expire --expire=now --all", "Bash", 2),
    ("block: A4 git reflog delete", "git reflog delete HEAD@{1}", "Bash", 2),
    ("block: A4 git diff --output", "git diff --output=C:/Temp/x.patch", "Bash", 2),
    ("block: A4 git log --output", "git log -1 --output=docs/notes.txt", "Bash", 2),
    ("block: A4 git grep -O pager", "git grep -Onotepad foo", "Bash", 2),
    ("block: A4 git grep --open-files-in-pager", "git grep --open-files-in-pager=notepad foo", "Bash", 2),
    ("block: A4 git diff --ext-diff", "git diff --ext-diff", "Bash", 2),
    ("block: A4 git show --textconv", "git show --textconv HEAD:README.md", "Bash", 2),
    ("block: A4 git -c core.pager", "git -c core.pager=notepad log", "Bash", 2),
    ("block: A4 git -c diff.external", "git -c diff.external=x.sh diff", "Bash", 2),
    ("block: A4 gh --help as operand value", "gh pr merge 1 --subject --help", "Bash", 2),
    ("block: A4 gh merge with trailing --help", "gh pr merge 3 --squash --help", "Bash", 2),
    ("block: A4 gh api POST with --help token", "gh api repos/o/r/issues -X POST --help", "Bash", 2),
    ("block: shell redirect into SPEC", "echo x >> docs/SPEC.md", "Bash", 2),
    ("block: attached redirect into feature_list", "echo x >feature_list.json", "Bash", 2),
    ("block: Remove-Item SPEC", "Remove-Item docs/SPEC.md", "PowerShell", 2),
    ("block: perl -pi feature_list", "perl -pi -e 's/false/true/' feature_list.json", "Bash", 2),
    ("allow: A4 git config get (new syntax)", "git config get core.bare", "Bash", 0),
    ("allow: A4 git config list", "git config list", "Bash", 0),
    ("allow: A4 git config --file --get", "git config --file .git/config --get core.bare", "Bash", 0),
    ("allow: A4 git log --grep=rename on SPEC", "git log --grep=rename --oneline -- docs/SPEC.md", "Bash", 0),
    ("allow: git log -- feature_list.json", "git log --oneline -3 -- feature_list.json", "Bash", 0),
    ("allow: git reflog (show)", "git reflog -5", "Bash", 0),
    ("allow: git reflog show", "git reflog show HEAD -3", "Bash", 0),
    ("allow: git -c color.ui=never log", "git -c color.ui=never log --oneline -1", "Bash", 0),
    ("allow: git grep -n", "git grep -n passes -- feature_list.json", "Bash", 0),
    ("allow: gh pr merge --help (plain help)", "gh pr merge --help", "Bash", 0),
    ("allow: gh help pr", "gh help pr", "Bash", 0),
    ("allow: diff of SPEC to stdout", "git diff -- docs/SPEC.md", "Bash", 0),
    # --- PR #3 GitHub Codex review (2026-11-22): reproduced by Claude, then fixed
    ("block: PR3 $() inside double quotes", 'echo "$(codex exec --dangerously-bypass-approvals-and-sandbox x)"', "Bash", 2),
    ("block: PR3 backticks inside double quotes", 'echo "`git push`"', "Bash", 2),
    ("block: PR3 $() git push inside double quotes", 'echo "done: $(git push origin main)"', "Bash", 2),
    ("block: PR3 redirect to docs/./SPEC.md", "echo frozen > docs/./SPEC.md", "Bash", 2),
    ("block: PR3 redirect to docs//SPEC.md", "echo frozen > docs//SPEC.md", "Bash", 2),
    ("block: PR3 Set-Content ..\\repo\\docs\\SPEC.md", "Set-Content ..\\repo\\docs\\SPEC.md x", "PowerShell", 2),
    ("block: PR3 redirect to ./feature_list.json", "echo x > ./feature_list.json", "Bash", 2),
    ("allow: PR3 single-quoted $() is text", "echo 'run $(git push) later'", "Bash", 0),
    ("allow: PR3 $() read-only inside double quotes", 'echo "head: $(git rev-parse HEAD)"', "Bash", 0),
    ("allow: PR3 cat docs/./SPEC.md", "cat docs/./SPEC.md", "Bash", 0),
]
for label, cmd, tool, want in SHELL_CASES:
    check(label, run(sh(cmd.replace("ROOTPATH", ROOT.replace("\\", "/")), tool), TMP_MAIN), want)

# --- table D revised 2026-11-22: Claude may branch, add, commit, push and open the PR on a feature branch
for label, cmd, want in [
    ("allow: feature git add", "git add -A", 0),
    ("allow: feature git add paths", "git add .claude/hooks/guard.py progress.md", 0),
    ("allow: feature git commit", 'git commit -m "fix: x"', 0),
    ("block: plain git push (strict form only, PR #3 ca89986 review)", "git push", 2),
    ("allow: feature git push -u origin current", "git push -u origin feat/x", 0),
    ("block: git push origin HEAD (strict form only)", "git push origin HEAD", 2),
    ("allow: git switch -c new branch", "git switch -c chore/new-thing", 0),
    ("allow: git checkout -b new branch from main", "git checkout -b fix/y main", 0),
    ("allow: gh pr create draft", 'gh pr create --draft --base main --title "t" --body-file C:/Temp/b.md', 0),
    ("allow: gh pr edit body", "gh pr edit 3 --body-file C:/Temp/b.md", 0),
    ("allow: gh pr comment codex review", 'gh pr comment 3 --body "@codex review"', 0),
    ("block: git push --force", "git push --force", 2),
    ("block: git push -f", "git push -f origin feat/x", 2),
    ("block: git push --force-with-lease", "git push --force-with-lease", 2),
    ("block: git push +refspec", "git push origin +feat/x", 2),
    ("block: git push to main", "git push origin main", 2),
    ("block: git push HEAD:main", "git push origin HEAD:main", 2),
    ("block: git push other branch", "git push origin other-branch", 2),
    ("block: git push --delete", "git push --delete origin feat/x", 2),
    ("block: git push --tags", "git push --tags", 2),
    ("block: git push --all", "git push --all", 2),
    ("block: git commit --amend", 'git commit --amend -m "x"', 2),
    ("block: git commit --no-verify", 'git commit --no-verify -m "x"', 2),
    ("block: git commit -n", 'git commit -n -m "x"', 2),
    ("block: git add -f", "git add -f .env", 2),
    ("block: git switch main", "git switch main", 2),
    ("block: git checkout main", "git checkout main", 2),
    ("block: git switch -c main", "git switch -c main", 2),
    ("block: git checkout -b with --orphan", "git checkout --orphan x", 2),
    ("allow: git merge main into feature (2026-11-23)", "git merge main", 0),
    ("block: git rebase", "git rebase main", 2),
    ("block: git reset", "git reset --hard HEAD~1", 2),
    ("block: git tag create", "git tag v1", 2),
    ("block: git pull", "git pull", 2),
    ("block: gh pr merge", "gh pr merge 3 --squash", 2),
    ("block: gh pr close", "gh pr close 3", 2),
    ("block: gh pr review approve", "gh pr review 3 --approve", 2),
    ("block: gh pr ready", "gh pr ready 3", 2),
    ("block: gh release create", "gh release create v1", 2),
]:
    check(label + " [feature branch]", run(sh(cmd), TMP_FEAT), want)
# --- 2026-11-23 (owner: "PCコマンドもClaudeが実行するようにして"): fetch, switch to an existing
# feature branch with a clean tree, merge into the current feature branch, commit --no-edit
SYNC = tempfile.mkdtemp()
_g = lambda *a: subprocess.run(["git", "-C", SYNC] + list(a), check=True, capture_output=True)
_g("init", "-q", "-b", "main")
_g("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init")
_g("branch", "feat/other")
_g("switch", "-q", "-c", "feat/x")
with open(os.path.join(SYNC, "tracked.txt"), "w") as f:
    f.write("a")
_g("add", "tracked.txt")
_g("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "tracked")
for label, cmd, want in [
    ("allow: git fetch", "git fetch", 0),
    ("allow: git fetch origin main", "git fetch origin main", 0),
    ("allow: git fetch --prune origin", "git fetch --prune origin", 0),
    ("block: git fetch other remote", "git fetch upstream", 2),
    ("block: git fetch --all", "git fetch --all", 2),
    ("block: git fetch refspec main:main", "git fetch origin main:main", 2),
    ("block: git fetch +refspec", "git fetch origin +feat/x", 2),
    ("block: git fetch --upload-pack", "git fetch --upload-pack=x origin", 2),
    ("allow: git switch existing feature branch (clean tree)", "git switch feat/other", 0),
    ("allow: git switch -q existing feature branch", "git switch -q feat/other", 0),
    ("block: git switch main (existing, protected)", "git switch main", 2),
    ("block: git switch master", "git switch master", 2),
    ("block: git switch missing branch", "git switch feat/missing", 2),
    ("block: git switch --discard-changes", "git switch --discard-changes feat/other", 2),
    ("block: git switch -f", "git switch -f feat/other", 2),
    ("block: git switch --merge", "git switch --merge feat/other", 2),
    ("block: git switch --detach", "git switch --detach feat/other", 2),
    ("block: git switch - (previous branch)", "git switch -", 2),
    ("block: git checkout existing branch (switch only)", "git checkout feat/other", 2),
    ("block: git checkout -- file", "git checkout -- tracked.txt", 2),
    ("allow: git merge origin/main", "git merge origin/main", 0),
    ("allow: git merge --no-edit origin/main", "git merge --no-edit origin/main", 0),
    ("allow: git merge another feature branch", "git merge --no-ff feat/other", 0),
    ("allow: git merge --abort", "git merge --abort", 0),
    ("allow: git merge --continue", "git merge --continue", 0),
    ("allow: git commit --no-edit (after conflicts)", "git commit --no-edit", 0),
    ("block: git merge -s ours", "git merge -s ours main", 2),
    ("block: git merge -X theirs", "git merge -X theirs main", 2),
    ("block: git merge --squash", "git merge --squash main", 2),
    ("block: git merge --allow-unrelated-histories", "git merge --allow-unrelated-histories x", 2),
    ("block: git merge two branches", "git merge a b", 2),
    ("block: git merge --abort with branch", "git merge --abort main", 2),
    ("block: git merge no branch", "git merge", 2),
    ("block: git pull (still human)", "git pull", 2),
    ("block: git rebase (still human)", "git rebase main", 2),
    ("block: git reset (still human)", "git reset --hard origin/main", 2),
    ("block: git push origin main (still human)", "git push origin main", 2),
    ("block: gh pr merge (still human)", "gh pr merge 9 --merge", 2),
]:
    check(label + " [sync]", run(sh(cmd), SYNC), want)
# uncommitted tracked change: switching could carry another thread's work along
with open(os.path.join(SYNC, "tracked.txt"), "w") as f:
    f.write("b")
check("block: git switch with uncommitted changes [sync]", run(sh("git switch feat/other"), SYNC), 2)
check("allow: git switch -c with uncommitted changes (unchanged rule) [sync]", run(sh("git switch -c feat/new"), SYNC), 0)
# merging on main stays the human's
_g("checkout", "-q", "--", "tracked.txt")
_g("switch", "-q", "main")
check("block: git merge on main [sync]", run(sh("git merge feat/x"), SYNC), 2)
check("block: git commit --no-edit on main [sync]", run(sh("git commit --no-edit"), SYNC), 2)
check("allow: git switch from main to a feature branch [sync]", run(sh("git switch feat/x"), SYNC), 0)
# --- PR #3 Codex review of ca89986 (2026-11-23): reproduced by Claude, then fixed
FM = TMP_MAIN.replace("\\", "/")
FF = TMP_FEAT.replace("\\", "/")
for label, cmd, want in [
    ("block: push -vf (bundled force)", "git push -vf origin HEAD", 2),
    ("block: push -uf (bundled force)", "git push -uf origin feat/x", 2),
    ("block: push --branches (alias of --all)", "git push --branches", 2),
    ("block: push --forc (abbreviated --force)", "git push --forc origin feat/x", 2),
    ("block: push -v (not in allowlist)", "git push -v origin feat/x", 2),
    ("block: push to another remote", "git push upstream feat/x", 2),
    ("block: commit -anm (bundled no-verify)", 'git commit -anm "x"', 2),
    ("block: commit --am (abbreviated --amend)", 'git commit --am -m "x"', 2),
    ("block: commit --allow-empty (not in allowlist)", 'git commit --allow-empty -m "x"', 2),
    ("block: add --forc (abbreviated --force)", "git add --forc .env", 2),
    ("block: add -Af (bundled force)", "git add -Af", 2),
    ("block: git -C <main worktree> commit", 'git -C ' + FM + ' commit -m "x"', 2),
    ("block: git -C <main worktree> push", "git -C " + FM + " push -u origin feat/x", 2),
    ("block: git --git-dir/--work-tree commit", "git --git-dir=" + FM + "/.git --work-tree=" + FM + ' commit -m "x"', 2),
    ("block: GIT_DIR= commit", "GIT_DIR=" + FM + '/.git git commit -m "x"', 2),
    ("block: PowerShell $env:GIT_DIR commit", "$env:GIT_DIR='" + FM + "/.git'; git commit -m x", 2),
    ("block: cd <main worktree> && commit", "cd " + FM + ' && git commit -m "x"', 2),
    ("block: cd to a variable && commit", 'cd $REPO && git commit -m "x"', 2),
    ("block: cd - && commit", 'cd - && git commit -m "x"', 2),
    ("allow: push -u origin <current>", "git push -u origin feat/x", 0),
    ("allow: push --set-upstream origin <current>", "git push --set-upstream origin feat/x", 0),
    ("allow: push origin <current>", "git push origin feat/x", 0),
    ("allow: commit -am", 'git commit -am "x"', 0),
    ("allow: commit -F file", "git commit -F C:/Temp/msg.txt", 0),
    ("allow: commit -m twice (attribution)", 'git commit -m "x" -m "Co-Authored-By: y"', 0),
    ("allow: add -A", "git add -A", 0),
    ("allow: git -C <this feature worktree> commit", "git -C " + FF + ' commit -m "x"', 0),
    ("allow: cd <this feature worktree> && commit", "cd " + FF + ' && git commit -m "x"', 0),
    ("allow: cd <this worktree>/sub && add", "cd " + FF + "/. && git add -A", 0),
]:
    check(label + " [feature branch]", run(sh(cmd), TMP_FEAT), want)
# --- 2026-11-23 CI failure: on GitHub's Windows runner TEMP is an 8.3 short path
# (C:\Users\RUNNER~1\...), while git reports the long path. The project dir given to the hook may be
# the short form; the worktree check must still recognise it as the same project.
if os.name == "nt":
    import ctypes
    long_dir = os.path.join(tempfile.mkdtemp(), "VeryLongProjectFolderNameForShortPathTest")
    os.makedirs(long_dir)
    subprocess.run(["git", "-C", long_dir, "init", "-q", "-b", "main"], check=True)
    subprocess.run(["git", "-C", long_dir, "switch", "-q", "-c", "feat/short"], check=True)
    buf = ctypes.create_unicode_buffer(1024)
    ctypes.windll.kernel32.GetShortPathNameW(long_dir, buf, 1024)
    short_dir = buf.value or long_dir
    check("allow: commit when the project dir is an 8.3 short path (%s)" % ("short" if short_dir != long_dir else "no 8.3 names on this volume"),
          run(sh('git commit -m "x"'), short_dir), 0)
    check("allow: push -u origin <current> with an 8.3 short project path",
          run(sh("git push -u origin feat/short"), short_dir), 0)
    check("block: commit on main still refused via 8.3 short path",
          run(sh('git -C ' + TMP_MAIN.replace("\\", "/") + ' commit -m "x"'), short_dir), 2)
for label, cmd in [
    ("git commit on main", 'git commit -m "x"'),
    ("git push on main", "git push"),
    ("git add on main", "git add -A"),
]:
    check("block: " + label, run(sh(cmd), TMP_MAIN), 2)

# --- writes
tmp = tempfile.mkdtemp()
subprocess.run(["git", "-C", tmp, "init", "-q", "-b", "main"], check=True)
w = lambda path, **k: {"tool_name": "Write", "tool_input": dict(file_path=path, **k)}
check("block: write in repo on main", run(w(os.path.join(tmp, "a.txt"), content="x"), tmp), 2)
subprocess.run(["git", "-C", tmp, "switch", "-q", "-c", "feat/x"], check=True)
check("allow: write in repo on feature branch", run(w(os.path.join(tmp, "a.txt"), content="x"), tmp), 0)
fl = os.path.join(tmp, "feature_list.json")
FL = '{\n  "items": [\n    {"id": "A-1", "passes": false},\n    {"id": "A-2", "passes": false},\n    {"id": "A-3", "passes": true}\n  ]\n}\n'
with open(fl, "w", encoding="utf-8", newline="") as f:
    f.write(FL.replace("\n", "\r\n"))  # CRLF like the real file
ed = lambda **k: {"tool_name": "Edit", "tool_input": dict(file_path=fl, **k)}
check("block: passes true (Write, whole file)", run(w(fl, content=FL.replace('"A-1", "passes": false', '"A-1", "passes": true')), tmp), 2)
check("block: passes true (Edit, key included)", run(ed(old_string='"A-1", "passes": false', new_string='"A-1", "passes": true'), tmp), 2)
check("block: value-only Edit false->true (Codex repro)", run(ed(old_string="false", new_string="true", replace_all=True), tmp), 2)
check("block: value-only Edit, first match only", run(ed(old_string="false", new_string="true"), tmp), 2)
check("block: MultiEdit sets passes true", run({"tool_name": "MultiEdit", "tool_input": {"file_path": fl, "edits": [
    {"old_string": '"A-1"', "new_string": '"A-1b"'}, {"old_string": '"A-1b", "passes": false', "new_string": '"A-1b", "passes": true'}]}}, tmp), 2)
check("block: new item with passes true", run(ed(old_string='{"id": "A-2", "passes": false}', new_string='{"id": "A-2", "passes": false}, {"id": "A-9", "passes": true}'), tmp), 2)
check("block: edit that cannot be applied", run(ed(old_string="zzz-not-there", new_string="true"), tmp), 2)
check("block: edit that breaks JSON", run(ed(old_string='"items": [', new_string='"items": ['+"{"), tmp), 2)
check("allow: unrelated edit while another id is already true", run(ed(old_string='"A-2", "passes": false', new_string='"A-2", "title": "x", "passes": false'), tmp), 0)
check("allow: add a new item with passes false", run(ed(old_string='{"id": "A-2", "passes": false}', new_string='{"id": "A-2", "passes": false}, {"id": "A-9", "passes": false}'), tmp), 0)
check("allow: Write unchanged passes", run(w(fl, content=FL), tmp), 0)
check("allow: write outside repo", run(w(os.path.join(tempfile.gettempdir(), "zz_guard_test.txt"), content="x"), tmp), 0)
check("allow: garbage stdin (fail open)", run("not json"), 0)

# --- frozen files (Edit/Write) and the default configuration (no guard_config.json)
os.makedirs(os.path.join(tmp, "docs"), exist_ok=True)
check("block: Write to a frozen file", run(w(os.path.join(tmp, "docs", "SPEC.md"), content="x"), tmp), 2)
check("block: Edit of a frozen file", run({"tool_name": "Edit", "tool_input": {
    "file_path": os.path.join(tmp, "docs", "SPEC.md"), "old_string": "a", "new_string": "b"}}, tmp), 2)
check("allow: Write next to a frozen file", run(w(os.path.join(tmp, "docs", "OTHER.md"), content="x"), tmp), 0)
_bare = tempfile.mkdtemp()
BARE_GUARD = os.path.join(_bare, "guard.py")
shutil.copyfile(os.path.join(HERE, "guard.py"), BARE_GUARD)


def run_bare(payload, project_dir):
    env = dict(os.environ, CLAUDE_PROJECT_DIR=project_dir)
    return subprocess.run([sys.executable, BARE_GUARD], input=json.dumps(payload),
                          capture_output=True, text=True, env=env).returncode


check("default config: block git push on main", run_bare(sh("git push origin main"), TMP_MAIN), 2)
check("default config: block gh pr merge", run_bare(sh("gh pr merge 3"), TMP_MAIN), 2)
check("default config: block write on main", run_bare(w(os.path.join(TMP_MAIN, "a.txt"), content="x"), TMP_MAIN), 2)
check("default config: allow git status", run_bare(sh("git status --short"), TMP_MAIN), 0)
check("default config: no frozen files", run_bare(w(os.path.join(tmp, "docs", "SPEC.md"), content="x"), tmp), 0)
check("default config: codex stays launcher-only", run_bare(sh("codex --anything"), TMP_MAIN), 2)
check("default config: grok stays launcher-only", run_bare(sh("grok -p hi"), TMP_MAIN), 2)


# --- wrongly typed config entries keep the safe defaults (Codex P2 on PR #40)
def run_with_config(cfg, payload, project_dir):
    d = tempfile.mkdtemp()
    g = os.path.join(d, "guard.py")
    shutil.copyfile(os.path.join(HERE, "guard.py"), g)
    with open(os.path.join(d, "guard_config.json"), "w", encoding="utf-8") as f:
        json.dump(cfg, f)
    env = dict(os.environ, CLAUDE_PROJECT_DIR=project_dir)
    return subprocess.run([sys.executable, g], input=json.dumps(payload),
                          capture_output=True, text=True, env=env).returncode


check("bad config: protected_branches as a string still blocks write on main",
      run_with_config({"protected_branches": "main"},
                      w(os.path.join(TMP_MAIN, "a.txt"), content="x"), TMP_MAIN), 2)
check("bad config: protected_branches as a string still blocks push to main",
      run_with_config({"protected_branches": "main"}, sh("git push origin main"), TMP_MAIN), 2)
check("bad config: launcher_only_tools as a list does not crash (push to main still blocked)",
      run_with_config({"launcher_only_tools": ["codex"]}, sh("git push origin main"), TMP_MAIN), 2)
check("bad config: frozen_files as a string is ignored, other entries kept",
      run_with_config({"frozen_files": "docs/SPEC.md", "protected_branches": ["main"]},
                      w(os.path.join(TMP_MAIN, "a.txt"), content="x"), TMP_MAIN), 2)
check("bad config: acceptance as a string does not crash",
      run_with_config({"acceptance": "feature_list.json"}, sh("git status --short"), TMP_MAIN), 0)


# --- OPS-002 (owner 2026-12-21: "毎回まかせたいのでルールを変えるPRを作って"): with
# claude_merges_prs + merge_repo, a PR merge as one exact token list only (Codex OPS-002-A1 #1)
SHA = "0123456789abcdef0123456789abcdef01234567"
R = "yamuay/anchorage-line-crm"
MERGE_ON = {"protected_branches": ["main"], "claude_merges_prs": True, "merge_repo": R}
CLI = "gh pr merge 15 --repo github.com/%s --merge --match-head-commit %s" % (R, SHA)
API = "gh api --hostname github.com -X PUT repos/%s/pulls/15/merge -f merge_method=merge -f sha=%s" % (R, SHA)
for label, cmd, want in [
    ("allow: exact CLI form", CLI, 0),
    ("allow: exact API form", API, 0),
    ("block: CLI without host in --repo (A2 #1)", CLI.replace("github.com/", ""), 2),
    ("block: CLI other host", CLI.replace("github.com/", "evil.example/"), 2),
    ("block: CLI without --repo", "gh pr merge 15 --merge --match-head-commit " + SHA, 2),
    ("block: CLI other repo", CLI.replace(R, "other/repo"), 2),
    ("block: CLI -R short form", CLI.replace("--repo", "-R"), 2),
    ("block: CLI global -R before pr", "gh -R other/repo " + CLI[3:], 2),
    ("block: CLI other order", "gh pr merge 15 --merge --repo github.com/%s --match-head-commit %s" % (R, SHA), 2),
    ("block: CLI = form", CLI.replace("--match-head-commit ", "--match-head-commit="), 2),
    ("block: CLI short sha", CLI.replace(SHA, "abc123"), 2),
    # wrappers, prefixes, pipes, chains and xargs can change the final argv: refused (A2 #2)
    ("block: CLI via bash -c", "bash -c '%s'" % CLI, 2),
    ("block: CLI via powershell -Command", 'powershell -NoProfile -Command "%s"' % CLI, 2),
    ("block: CLI with env prefix", "GH_HOST=evil.example " + CLI, 2),
    ("block: CLI with env command", "env GH_HOST=evil.example " + CLI, 2),
    ("block: CLI through xargs", "echo --admin | xargs " + CLI, 2),
    ("block: CLI after a chain", "git status && " + CLI, 2),
    ("block: CLI before a chain", CLI + " && git status", 2),
    ("block: CLI in a subshell", "(%s)" % CLI, 2),
    ("block: CLI with quotes", CLI.replace(R, "'%s'" % R), 2),
    ("block: CLI with double space", CLI.replace(" --merge", "  --merge"), 2),
    ("block: API without --hostname (A2 #1)", API.replace("--hostname github.com ", ""), 2),
    ("block: API other host", API.replace("--hostname github.com", "--hostname evil.example"), 2),
    ("block: API via bash -c", "bash -c '%s'" % API, 2),
    ("block: API through xargs", "echo -fx=y | xargs " + API, 2),
    ("block: CLI uppercase sha", CLI.replace(SHA, SHA.upper()), 2),
    ("block: CLI squash", CLI.replace("--merge", "--squash"), 2),
    ("block: CLI rebase", CLI.replace("--merge", "--rebase"), 2),
    ("block: CLI --admin", CLI + " --admin", 2),
    ("block: CLI --auto", CLI + " --auto", 2),
    ("block: CLI --delete-branch", CLI + " -d", 2),
    ("block: CLI number 0", CLI.replace(" 15 ", " 0 "), 2),
    ("block: API other repo", API.replace(R, "other/repo"), 2),
    ("block: API extra -H", API + " -H Accept:x", 2),
    ("block: API extra --jq", API + " --jq .sha", 2),
    ("block: API typed -F fields", API.replace("-f ", "-F "), 2),
    ("block: API squash", API.replace("merge_method=merge", "merge_method=squash"), 2),
    ("block: API without sha", "gh api -X PUT repos/%s/pulls/15/merge -f merge_method=merge" % R, 2),
    ("block: API extra field", API + " -f commit_title=x", 2),
    ("block: API --input", "gh api -X PUT repos/%s/pulls/15/merge --input b.json" % R, 2),
    ("block: API POST", API.replace("PUT", "POST"), 2),
    ("block: API --method=PUT", API.replace("-X PUT", "--method=PUT"), 2),
    ("block: API number with leading zero", API.replace("/pulls/15/", "/pulls/015/"), 2),
    ("block: API other endpoint", API.replace("/pulls/15/merge", "/merges"), 2),
    ("block: API leading slash", API.replace(" repos/", " /repos/"), 2),
    ("block: gh pr close still", "gh pr close 15", 2),
    ("block: gh pr review approve still", "gh pr review 15 --approve", 2),
    ("block: git push to main still", "git push origin main", 2),
]:
    check("merge on: " + label, run_with_config(MERGE_ON, sh(cmd), TMP_MAIN), want)
for label, cfg in [
    ("default (no merge keys)", {"protected_branches": ["main"]}),
    ("claude_merges_prs as a string", {"protected_branches": ["main"], "claude_merges_prs": "true", "merge_repo": R}),
    ("merge_repo missing", {"protected_branches": ["main"], "claude_merges_prs": True}),
    ("merge_repo malformed", {"protected_branches": ["main"], "claude_merges_prs": True, "merge_repo": "x"}),
]:
    check("merge off, %s: CLI blocked" % label, run_with_config(cfg, sh(CLI), TMP_MAIN), 2)
    check("merge off, %s: API blocked" % label, run_with_config(cfg, sh(API), TMP_MAIN), 2)
# the real project config enables exactly this repository; settings.json does not pre-allow merges
with open(os.path.join(HERE, "guard_config.json"), encoding="utf-8") as _f:
    _real = json.load(_f)
check("project config: merge_repo is this repository", _real.get("merge_repo"), R)
with open(os.path.join(ROOT, ".claude", "settings.json"), encoding="utf-8") as _f:
    check("project config: settings.json does not auto-allow gh pr merge", "gh pr merge" in _f.read(), False)

# an internal error on a merge-like command fails CLOSED; other internal errors still fail open (Codex OPS-002-A1 #2)
check("fail closed: unparsable merge-like command", run_with_config(MERGE_ON, {"tool_name": "Bash", "tool_input": {"command": ["gh", "pr", "merge", "1"]}}, TMP_MAIN), 2)
check("fail open: unparsable other command", run_with_config(MERGE_ON, {"tool_name": "Bash", "tool_input": {"command": ["git", "status"]}}, TMP_MAIN), 0)


def run_raw_with_config(cfg, raw, project_dir):
    d = tempfile.mkdtemp()
    g = os.path.join(d, "guard.py")
    shutil.copyfile(os.path.join(HERE, "guard.py"), g)
    with open(os.path.join(d, "guard_config.json"), "w", encoding="utf-8") as f:
        json.dump(cfg, f)
    env = dict(os.environ, CLAUDE_PROJECT_DIR=project_dir)
    return subprocess.run([sys.executable, g], input=raw, capture_output=True, text=True, env=env).returncode


# unreadable payloads (Codex OPS-002-A2 #3): fail closed when they mention a merge, else open
check("fail closed: invalid JSON mentioning merge", run_raw_with_config(MERGE_ON, '{"tool_name": "Bash", "tool_input": {"command": "gh pr merge 1"', TMP_MAIN), 2)
check("fail closed: non-object JSON mentioning merge", run_raw_with_config(MERGE_ON, '["gh pr merge 1"]', TMP_MAIN), 2)
check("fail open: non-object JSON without merge", run_raw_with_config(MERGE_ON, '["git status"]', TMP_MAIN), 0)
check("fail open: invalid JSON without merge", run_raw_with_config(MERGE_ON, 'not json', TMP_MAIN), 0)
check("fail closed: unparsable shell request mentioning MERGE in other case",
      run_with_config(MERGE_ON, {"tool_name": "Bash", "tool_input": {"command": ["curl", "-X", "PUT", "https://x/pulls/1/MERGE"]}}, TMP_MAIN), 2)

# Codex OPS-002-A3 #2: wrong-shaped payloads and escaped spellings fail closed; the hook blocks on failure
check("fail closed: list-valued tool_name mentioning merge", run_raw_with_config(MERGE_ON, '{"tool_name": ["Bash"], "tool_input": {"command": "gh pr merge 1"}}', TMP_MAIN), 2)
check("fail closed: string tool_input mentioning merge", run_raw_with_config(MERGE_ON, '{"tool_name": "Bash", "tool_input": "gh pr merge 1"}', TMP_MAIN), 2)
check("fail closed: unreadable request with a \\u escape", run_raw_with_config(MERGE_ON, '{"tool_name": "Bash", "tool_input": {"command": "gh pr m\\u0065rge 1"', TMP_MAIN), 2)
check("fail open: wrong-shaped request without merge", run_raw_with_config(MERGE_ON, '{"tool_name": ["Bash"], "tool_input": {"command": "git status"}}', TMP_MAIN), 0)
with open(os.path.join(ROOT, ".claude", "settings.json"), encoding="utf-8") as _f:
    _hooks = [h for m in json.load(_f)["hooks"]["PreToolUse"] for h in m["hooks"] if "guard.py" in h.get("command", "")]
check("project config: the guard hook blocks when it fails (onFailure)", [h.get("onFailure") for h in _hooks], ["block"])


# Codex OPS-002-A4: a stdin read error blocks; missing or falsey fields count as wrong-shaped
def run_bytes_with_config(cfg, data, project_dir):
    d = tempfile.mkdtemp()
    g = os.path.join(d, "guard.py")
    shutil.copyfile(os.path.join(HERE, "guard.py"), g)
    with open(os.path.join(d, "guard_config.json"), "w", encoding="utf-8") as f:
        json.dump(cfg, f)
    env = dict(os.environ, CLAUDE_PROJECT_DIR=project_dir, PYTHONIOENCODING="utf-8:strict", PYTHONUTF8="1")
    return subprocess.run([sys.executable, g], input=data, capture_output=True, env=env).returncode


check("fail closed: stdin that cannot be decoded (read error)", run_bytes_with_config(MERGE_ON, b'{"tool_name": "Bash", "tool_input": {"command": "\xff\xfe"}}', TMP_MAIN), 2)
check("fail closed: missing tool_name mentioning merge", run_raw_with_config(MERGE_ON, '{"tool_input": {"command": "echo merge"}}', TMP_MAIN), 2)
check("fail closed: list tool_input mentioning merge", run_raw_with_config(MERGE_ON, '{"tool_name": "Bash", "tool_input": [], "x": "merge"}', TMP_MAIN), 2)
check("fail closed: missing tool_input mentioning merge", run_raw_with_config(MERGE_ON, '{"tool_name": "Bash", "x": "merge"}', TMP_MAIN), 2)
check("fail open: missing tool_input without merge", run_raw_with_config(MERGE_ON, '{"tool_name": "Bash"}', TMP_MAIN), 0)


# Codex OPS-002-A5 #1: exit 2 even when stderr is closed
def run_closed_stderr(cfg, payload, project_dir):
    d = tempfile.mkdtemp()
    g = os.path.join(d, "guard.py")
    shutil.copyfile(os.path.join(HERE, "guard.py"), g)
    with open(os.path.join(d, "guard_config.json"), "w", encoding="utf-8") as f:
        json.dump(cfg, f)
    env = dict(os.environ, CLAUDE_PROJECT_DIR=project_dir)
    code = "import sys, runpy; sys.stderr.close(); sys.argv = [%r]; runpy.run_path(%r, run_name='__main__')" % (g, g)
    return subprocess.run([sys.executable, "-c", code], input=json.dumps(payload), capture_output=True,
                          text=True, env=env).returncode


check("block with a closed stderr still exits 2", run_closed_stderr(MERGE_ON, sh("git push origin main"), TMP_MAIN), 2)

print("\n%s" % ("ALL PASS" if not fails else "FAILED: %s" % fails))
sys.exit(1 if fails else 0)
