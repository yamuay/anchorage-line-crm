#!/usr/bin/env python3
"""PreToolUse guard for Claude Code (generic harness template).

Source: the development-harness template (docs/harness/). Project values live in
guard_config.json next to this file; this script should not need editing.

Enforces in code what CLAUDE.md / AGENTS.md state in prose:

  1. Edit/Write inside this repo is refused while on a protected branch (main/master) or a
     detached HEAD.
  2. Frozen files (config `frozen_files`, e.g. the frozen spec) cannot be edited by Edit/Write
     or by a shell write.
  3. The acceptance flag (config `acceptance`, e.g. "passes": true in feature_list.json) cannot
     be set by Claude: only the human may, after the real acceptance test. Shell writes to that
     file are refused too.
  4. git and gh are ALLOWLISTS (with config `claude_merges_prs` + `merge_repo`, also a PR merge
     when the whole command is exactly one of pinned_merge_forms(); an unreadable or failing check
     of a request that mentions "merge" fails CLOSED): read-only commands (status/diff/log/show/..., gh pr view/list/...)
     plus, on a work branch of this worktree, branch creation, switching to an existing work
     branch with a clean tree, fetch from the remote, merging a branch into the current work
     branch, add, commit, push of the current branch and gh pr create/edit/comment.
     Everything else (push to main, force push, rebase, reset, tag, gh pr merge, ...) is refused.
  5. Tools listed in config `launcher_only_tools` (e.g. other AI CLIs) are never launched
     directly, only through a reviewed launcher script (Claude's hooks do not apply inside
     those tools, so the launcher fixes their flags, environment and folders).
  6. Constructs whose real command cannot be read from the text (variable or computed command
     names, Start-Process / Invoke-Command / aliases / eval with a protected tool,
     powershell -EncodedCommand) are refused.

Exit code 2 = block; the stderr text, when it can be written (best effort), is shown to Claude.
block() raises SystemExit(2) after ordinary (Exception) failures of that message; a
BaseException such as KeyboardInterrupt, or a stream flush failure at interpreter shutdown,
can still end the process with another status (Codex OPS-002-A6).
Internal errors caught by main(): a stdin read failure blocks; an unreadable or wrong-shaped payload, or an
error while checking a shell request, blocks when the request mentions "merge" (or holds a
\\u escape); any other error caught there fails OPEN (exit 0) so a broken hook never bricks a
session. A hook that cannot start or times out blocks through settings.json `onFailure`.
settings.json `permissions.deny` is the second layer. It is a text check, not a sandbox:
a fence against accidental mistakes, not a security boundary.
"""
from __future__ import annotations

import json
import os
import posixpath
import re
import subprocess
import sys

DEFAULT_CONFIG = {
    "rules_doc": "CLAUDE.md",
    "protected_branches": ["main", "master"],
    "remote": "origin",
    "frozen_files": [],
    "acceptance": None,
    # codex / grok stay launcher-only even when guard_config.json is missing or broken
    # (anchorage-line-crm, Codex OPS-001-A1 finding 2)
    "launcher_only_tools": {
        "codex": "Use the reviewed launcher scripts/run-codex-review.ps1.",
        "grok": "Use the reviewed launcher scripts/run-grok-critique.ps1.",
    },
    # true: Claude may merge a PR, only in the pinned form (merge commit + reviewed head SHA).
    # Off unless the owner turns it on in guard_config.json (anchorage-line-crm OPS-002)
    "claude_merges_prs": False,
    # the only repository a merge may target ("owner/name"); empty = no merges
    "merge_repo": "",
}


def load_config() -> dict:
    """guard_config.json next to this file. A missing or broken file means the defaults
    (protected branches and the git/gh allowlists still apply)."""
    cfg = dict(DEFAULT_CONFIG)
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "guard_config.json"),
                  encoding="utf-8") as f:
            user = json.load(f)
        if isinstance(user, dict):
            cfg.update({k: v for k, v in user.items() if k in DEFAULT_CONFIG and _valid(k, v)})
    except Exception:
        pass
    return cfg


def _is_str_list(v) -> bool:
    return isinstance(v, list) and all(isinstance(x, str) for x in v)


def _valid(key: str, value) -> bool:
    """Type check for one config entry. A wrongly typed entry is ignored and its safe default
    kept (e.g. "protected_branches": "main" must not become the set of letters m, a, i, n)."""
    if key in ("rules_doc", "remote"):
        return isinstance(value, str) and bool(value)
    if key == "protected_branches":
        return _is_str_list(value) and bool(value)
    if key == "frozen_files":
        return _is_str_list(value)
    if key == "acceptance":
        return value is None or (isinstance(value, dict) and isinstance(value.get("file"), str)
                                 and all(isinstance(value.get(k, ""), str)
                                         for k in ("list_key", "id_key", "flag_key")))
    if key == "launcher_only_tools":
        return isinstance(value, dict) and all(isinstance(v, str) for v in value.values())
    if key == "claude_merges_prs":
        return isinstance(value, bool)
    if key == "merge_repo":
        return isinstance(value, str) and bool(re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", value))
    return False


def _norm_rel(p: str) -> str:
    return posixpath.normpath(str(p).replace("\\", "/")).lower().lstrip("/")


CONFIG = load_config()
RULES_DOC = str(CONFIG.get("rules_doc") or "CLAUDE.md")
REMOTE = str(CONFIG.get("remote") or "origin")
PROTECTED_BRANCHES = {str(b).lower() for b in (CONFIG.get("protected_branches") or ["main", "master"])}
FROZEN_FILES = [_norm_rel(p) for p in (CONFIG.get("frozen_files") or []) if p]
ACCEPTANCE = CONFIG.get("acceptance") if isinstance(CONFIG.get("acceptance"), dict) else None
ACC_FILE = _norm_rel(ACCEPTANCE.get("file") or "") if ACCEPTANCE else ""
ACC_LIST = (ACCEPTANCE or {}).get("list_key") or "items"
ACC_ID = (ACCEPTANCE or {}).get("id_key") or "id"
ACC_FLAG = (ACCEPTANCE or {}).get("flag_key") or "passes"
CLAUDE_MERGES = CONFIG.get("claude_merges_prs") is True
MERGE_REPO = str(CONFIG.get("merge_repo") or "")
LAUNCHER_ONLY = {str(k).lower(): str(v) for k, v in (CONFIG.get("launcher_only_tools") or {}).items()
                 if re.fullmatch(r"[A-Za-z0-9_-]+", str(k))}

WRITE_TOOLS = {"Edit", "Write", "MultiEdit", "NotebookEdit"}
SHELL_TOOLS = {"Bash", "PowerShell"}


def block(msg: str) -> None:
    try:  # the message is best effort; exit 2 even when writing it raises an Exception (Codex OPS-002-A5 #1, A6)
        sys.stderr.write(msg.rstrip() + "\n")
        sys.stderr.flush()
    except Exception:
        pass
    raise SystemExit(2)


def repo_root(data: dict) -> str:
    return os.path.normcase(os.path.abspath(
        os.environ.get("CLAUDE_PROJECT_DIR") or data.get("cwd") or os.getcwd()))


def current_branch(root: str) -> str:
    try:
        out = subprocess.run(
            ["git", "-C", root, "branch", "--show-current"],
            capture_output=True, text=True, timeout=5, check=True,
        ).stdout.strip()
        return out
    except Exception:
        return "?"  # unknown -> do not block


def inside(root: str, path: str) -> bool:
    p = os.path.normcase(os.path.abspath(path))
    return p == root or p.startswith(root + os.sep)


def check_write(data: dict) -> None:
    ti = data.get("tool_input") or {}
    path = ti.get("file_path") or ti.get("notebook_path")
    if not path:
        return
    root = repo_root(data)
    if not os.path.isabs(path):
        path = os.path.join(root, path)
    if not inside(root, path):
        return  # memory files, scratchpad, other repos: not our business

    branch = current_branch(root)
    if branch.lower() in PROTECTED_BRANCHES or branch == "":
        block(
            "BLOCKED: this repo is on '%s' (or a detached HEAD). Never develop directly on a "
            "protected branch; one task per branch/PR. Create a work branch first "
            "(git switch -c <branch>), then retry (%s)." % (branch or "detached", RULES_DOC)
        )

    rel = _norm_rel(os.path.relpath(path, root))
    if rel in FROZEN_FILES:
        block("BLOCKED: '%s' is a frozen file (guard_config.json `frozen_files`). Changing it "
              "needs the owner's approval first; propose the change to the human instead (%s)."
              % (rel, RULES_DOC))
    if ACC_FILE and rel == ACC_FILE:
        try:
            check_passes(path, ti)
        except SystemExit:
            raise
        except Exception as e:  # cannot verify -> do not allow
            block("BLOCKED: could not verify this %s edit (%s). %s:true is human-only; make "
                  "the edit smaller or ask the human." % (ACC_FILE, e, ACC_FLAG))


def _passes_map(text: str):
    try:
        d = json.loads(text)
        return {str(i.get(ACC_ID)): i.get(ACC_FLAG) for i in d.get(ACC_LIST, []) if isinstance(i, dict)}
    except Exception:
        return None


def _is_true(v) -> bool:
    return v is True or str(v).strip().lower() == "true"


def check_passes(path: str, ti: dict) -> None:
    """Apply the edit to the current file in memory and refuse if any item's `passes`
    becomes true (value-only edits like false->true with replace_all are caught)."""
    try:
        with open(path, encoding="utf-8") as f:
            before = f.read().replace("\r\n", "\n")
    except FileNotFoundError:
        before = ""
    if "content" in ti:  # Write
        after = ti["content"].replace("\r\n", "\n")
    else:  # Edit / MultiEdit
        edits = ti.get("edits") or [ti]
        after = before
        for e in edits:
            old = (e.get("old_string") or "").replace("\r\n", "\n")
            new = (e.get("new_string") or "").replace("\r\n", "\n")
            if old == "" and not after.strip():
                after = new
                continue
            if old == "" or old not in after:
                block("BLOCKED: cannot apply this %s edit to the current file to verify `%s` "
                      "(old_string not found or empty)." % (ACC_FILE, ACC_FLAG))
            after = after.replace(old, new) if e.get("replace_all") else after.replace(old, new, 1)
    after_map = _passes_map(after)
    if after_map is None:
        block("BLOCKED: %s would not be valid JSON after this edit, so `%s` cannot be "
              "verified." % (ACC_FILE, ACC_FLAG))
    before_map = _passes_map(before) or {}
    newly_true = [k for k, v in after_map.items() if _is_true(v) and not _is_true(before_map.get(k))]
    if newly_true:
        block(
            "BLOCKED: this edit would set %s:true for %s. %s must keep %s:false until the "
            "human has completed the required acceptance test (%s). Propose the change to the "
            "human instead."
            % (ACC_FLAG, ", ".join(newly_true[:5]), ACC_FILE, ACC_FLAG, RULES_DOC)
        )


TOOL_NAMES = ("git", "gh") + tuple(sorted(LAUNCHER_ONLY))
SHELLS = ("bash", "sh", "zsh", "dash", "cmd", "powershell", "pwsh")
EXE_SUFFIXES = (".exe", ".cmd", ".bat", ".com", ".ps1")
QUOTED = "__QUOTED__"

# ---- git: read-only allowlist -------------------------------------
GIT_READONLY = {
    "status", "diff", "log", "show", "rev-parse", "ls-files", "ls-tree", "cat-file", "blame",
    "grep", "shortlog", "describe", "rev-list", "merge-base", "name-rev", "for-each-ref",
    "show-ref", "whatchanged", "count-objects", "check-ignore", "check-attr", "var", "version",
    "help", "diff-tree", "diff-files", "diff-index", "show-branch", "reflog", "range-diff",
}
# subcommands that are read-only only in some forms
GIT_LIST_FORMS = {"branch", "tag", "remote", "config", "stash", "worktree", "notes", "submodule"}
GIT_GLOBAL_VALUE_OPTS = ("-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env",
                         "--exec-path", "--super-prefix")
BRANCH_FLAGS = {"--show-current", "--list", "-l", "-a", "--all", "-r", "--remotes", "-v", "-vv",
                "--verbose", "--no-color", "--color", "--column", "--no-column", "-i",
                "--ignore-case", "--omit-empty"}
BRANCH_VALUE_FLAGS = {"--contains", "--no-contains", "--merged", "--no-merged", "--points-at",
                      "--sort", "--format"}
TAG_FLAGS = {"-l", "--list", "-n", "--column", "--no-column", "-i", "--ignore-case",
             "--omit-empty", "--color", "--no-color"}
TAG_VALUE_FLAGS = BRANCH_VALUE_FLAGS
CONFIG_READ_FLAGS = {"--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list", "-l",
                     "--show-origin", "--show-scope", "--name-only", "--null", "-z", "--global",
                     "--system", "--local", "--worktree", "--includes", "--no-includes", "--type",
                     "--bool", "--int", "--path", "--default", "--file", "-f", "--blob"}
# `git -c key=value` is allowed only for display settings; pager/editor/ssh/diff drivers/hooks run programs
GIT_SAFE_CONFIG_RE = re.compile(
    r"^(core\.quotepath|core\.autocrlf|core\.safecrlf|color\.[\w.]+|log\.\w+|diff\.renames|"
    r"diff\.colormoved|i18n\.\w+|advice\.\w+|safe\.directory|column\.\w+|format\.pretty)=", re.I)
GIT_FORBIDDEN_OPTS = {"--ext-diff", "--textconv", "--exec", "--upload-pack", "--receive-pack",
                      "--open-files-in-pager", "--output-directory"}

# ---- gh: read-only allowlist ---------------------------------------------------------------
GH_READONLY = {
    ("pr", "view"), ("pr", "list"), ("pr", "diff"), ("pr", "checks"), ("pr", "status"),
    ("issue", "view"), ("issue", "list"), ("issue", "status"),
    ("repo", "view"), ("repo", "list"), ("run", "view"), ("run", "list"),
    ("release", "view"), ("release", "list"), ("workflow", "view"), ("workflow", "list"),
    ("auth", "status"), ("search", "prs"), ("search", "issues"), ("search", "code"),
    ("search", "repos"), ("search", "commits"), ("label", "list"), ("cache", "list"),
}
GH_SINGLE_READONLY = {"status", "help", "version", ""}
GH_GLOBAL_VALUE_OPTS = {"-R", "--repo", "--hostname"}

# ---- shell parsing ---------------------------------------------------------------------------
# bash -c "..." / cmd /s /c ... / powershell -NoProfile -ExecutionPolicy Bypass -Command "..." /
# iex "..." : check what the wrapper runs. Options (with an optional value) may precede the switch.
WRAPPER_RE = re.compile(
    r"(?:^|[\s;&|(/\\\"'])((?:(?:bash|sh|zsh|dash|cmd|powershell|pwsh)(?:\.exe)?[\"']?\s+"
    r"(?:(?:-{1,2}|/)[A-Za-z][\w-]*(?:\s+(?![-/])[^\s\"']+)?\s+)*?"
    r"(?:-c|-lc|/c|/k|/r|-command|-commandwithargs)"
    r"|iex|invoke-expression))\s+(\"(?:[^\"\\\\]|\\\\.)*\"|'[^']*'|[^;&|\r\n]+)",
    re.I | re.S,
)
# words that run the next word as a command (their own options are skipped too)
PREFIX_WORDS = {"env", "command", "exec", "sudo", "nohup", "time", "call", "&", ".", "builtin",
                "xargs", "if", "then", "else", "elif", "do", "while", "until", "!", "not",
                "start", "nice", "timeout", "stdbuf", "chronic"}
PREFIX_VALUE_OPTS = {"-u", "--unset", "-a", "-C", "--chdir", "-g", "/d", "-S", "--split-string",
                     "-n", "-k", "--signal"}
# constructs whose target command cannot be resolved from the text
DYNAMIC_FIRST = {"eval", "invoke-command", "icm", "start-process", "saps", "start-job",
                 "start-threadjob", "set-alias", "new-alias", "sal", "nal", "alias", "doskey",
                 "invoke-item", "ii", "runas", "wsl", "schtasks"}
REDIRECT_RE = re.compile(r"^\d*(?:<|>>?)(?:&\d*)?$")
REDIRECT_ATTACHED_RE = re.compile(r"^\d*(?:<|>>?)(?:&\d*|\S+)$")
PS_ENCODED_RE = re.compile(r"^-(?:e|ec|en|enc|enco|encod|encode|encoded|encodedc\w*)$", re.I)
PROTECTED_WORD_RE = re.compile(r"(?<![\w.-])(%s)(?:\.exe|\.cmd|\.bat|\.com)?(?![\w-])"
                               % "|".join(re.escape(t) for t in TOOL_NAMES), re.I)
WRITE_VERBS_RE = re.compile(
    r"(?<![\w-])(set-content|add-content|out-file|clear-content|remove-item|move-item|copy-item|"
    r"rename-item|new-item|tee-object|tee|sc|ac|ri|rm|del|erase|mv|cp|move|copy|ren|rename|"
    r"truncate|dd|sed\s+-i|perl\s+-pi)(?![\w-])|>{1,2}", re.I)


def is_protected_path(tok: str) -> bool:
    """A frozen file or the acceptance file after normalizing ./, //, .. and backslashes.
    Matches the repo-relative path or any path ending with it (absolute paths, `cd` targets)."""
    t = tok.strip("\"'").replace("\\", "/")
    t = re.sub(r"^\d*>>?", "", t)
    if not t:
        return False
    n = posixpath.normpath(t).lower()
    for f in FROZEN_FILES + ([ACC_FILE] if ACC_FILE else []):
        if n == f or n.endswith("/" + f):
            return True
    return False


def exe_name(tok: str) -> str:
    """`C:/x/git.exe`, `git.cmd`, `"git"` -> `git` (lowercase, no extension)."""
    base = os.path.basename(tok.replace("\\", "/")).lower()
    for suf in EXE_SUFFIXES:
        if base.endswith(suf):
            return base[: -len(suf)]
    return base


def _unquote_span(m: "re.Match[str]") -> str:
    """Quoted word -> the word (so `git "commit"` is seen as `git commit`); quoted text with
    whitespace -> one placeholder token (keeps flag/value positions). A quoted path to a checked
    tool or a shell is kept as its name."""
    body = m.group(0)[1:-1]
    name = exe_name(body)
    if name in TOOL_NAMES or name in SHELLS:
        return name
    return " %s " % QUOTED if re.search(r"\s", body) else body


def quoted_spans(cmd: str):
    return [m.span() for m in re.finditer(r'"(?:[^"\\]|\\.)*"|\'[^\']*\'', cmd)]


def prepare(cmd: str) -> str:
    """Undo escapes a shell undoes before running the command: `\\`+newline and backtick+newline
    continue the line, cmd's `^` escapes the next character, bash `$'...'` is a quoted string."""
    cmd = re.sub(r"\\\r?\n", " ", cmd)
    cmd = re.sub(r"`\r?\n", " ", cmd)
    cmd = cmd.replace("^", "")
    return cmd.replace("$'", "'")


def _unquote_double(m: "re.Match[str]") -> str:
    """Double-quoted text: like _unquote_span, but `$(...)` and backticks inside it still run in
    bash, so their contents are appended as separate commands to be checked (found in review)."""
    body = m.group(0)[1:-1]
    inner = re.findall(r"\$\(([^()]*)\)", body) + re.findall(r"`([^`]*)`", body)
    return _unquote_span(m) + "".join(" ; %s ; " % x for x in inner if x.strip())


def normalize(cmd: str) -> str:
    cmd = re.sub(r'"(?:[^"\\]|\\.)*"', _unquote_double, cmd)
    cmd = re.sub(r"'[^']*'", _unquote_span, cmd)
    cmd = re.sub(r"\d*>&\d*", " ", cmd)  # 2>&1 is a redirection, not `&`
    return re.sub(r"(\d*>>?|<)", r" \1 ", cmd)  # `git>out.log push` -> `git > out.log push`


def _is_assignment(tok: str) -> bool:
    return bool(re.fullmatch(r"\$?(?:env:)?\w+=\S*", tok, re.I))


def _strip_prefixes(toks: list[str]) -> list[str]:
    changed = True
    while toks and changed:
        changed = False
        if _is_assignment(toks[0]):
            toks, changed = toks[1:], True
            continue
        if len(toks) >= 2 and toks[0].startswith("$") and toks[1] == "=":  # `$x = git push`
            toks, changed = toks[2:], True
            continue
        if toks[0].lower() in PREFIX_WORDS:
            toks, changed = toks[1:], True
            while toks and (toks[0].startswith(("-", "/")) or toks[0] == QUOTED) \
                    and exe_name(toks[0]) not in TOOL_NAMES:
                opt = toks[0]
                toks = toks[1:]
                if opt in PREFIX_VALUE_OPTS and toks:
                    toks = toks[1:]
                if opt == "--":
                    break
    return toks


def segments(text: str):
    for seg in re.split(r"&&|\|\||;|\||&|\(|\)|\{|\}|`|\r?\n", text):
        raw = seg.strip().split()
        toks, i = [], 0
        while i < len(raw):  # `< file`, `> out`, `2>> log`, `<file` are not command words
            if REDIRECT_RE.match(raw[i]):
                i += 2
                continue
            if REDIRECT_ATTACHED_RE.match(raw[i]):
                i += 1
                continue
            toks.append(raw[i])
            i += 1
        yield raw, _strip_prefixes(toks)


def variants(cmd: str):
    """Every reading the hook must consider: a backtick as bash substitution or PowerShell
    escape, a backslash kept (Windows path) or removed (bash escape: `git pu\\sh`)."""
    base = normalize(cmd)
    seen = set()
    for bt in (True, False):
        for bs in (False, True):
            v = base if bt else base.replace("`", "")
            if bs:
                v = re.sub(r"\\(?=\S)", "", v)
            if v not in seen:
                seen.add(v)
                yield v


def check_shell(data: dict) -> None:
    global ROOT, START_CWD, TOP_CMD
    TOP_CMD = str((data.get("tool_input") or {}).get("command") or "")
    ROOT = repo_root(data)
    START_CWD = os.path.normcase(os.path.abspath(data.get("cwd") or ROOT))
    check_text((data.get("tool_input") or {}).get("command") or "", 0)


ROOT = ""
TOP_CMD = ""  # the whole command as the tool received it (pinned merges must equal it exactly)
RAW = ""
START_CWD = ""
EFF_CWD = ""  # None = cannot be determined (cd to a variable, `cd -`, ...)
CD_WORDS = {"cd", "pushd", "set-location", "sl", "chdir", "push-location"}


def resolve_dir(base, arg: str):
    """Directory after `cd arg` from `base`; None when it cannot be read from the text."""
    if base is None:
        return None
    a = arg.strip("\"'")
    if not a or a == "-" or a == QUOTED or any(ch in a for ch in "$%`*?"):
        return None
    a = a.replace("\\", "/")
    m = re.match(r"^/([a-zA-Z])(/.*)?$", a)  # Git Bash /c/Users/... -> c:/Users/...
    if m:
        a = "%s:%s" % (m.group(1), m.group(2) or "/")
    if a.startswith("~"):
        a = os.path.expanduser(a)
    if not os.path.isabs(a):
        a = os.path.join(base, a)
    return os.path.normcase(os.path.abspath(a))


def check_text(cmd: str, depth: int) -> None:
    global RAW
    if depth == 0:
        RAW = cmd
    cmd = prepare(cmd)
    spans = quoted_spans(cmd)
    for m in (WRAPPER_RE.finditer(cmd) if depth < 3 else ()):
        start = m.start(1)
        if any(a <= start and m.end(1) <= b for a, b in spans):
            continue  # `echo 'bash -c git push'` is text, not a wrapper
        # the capture is one quoted string or the text up to the next separator, so several
        # wrappers in one line (`bash -c "a"; bash -c "b"`) are each found by finditer
        inner = m.group(2).strip()
        if len(inner) >= 2 and inner[0] == inner[-1] and inner[0] in "\"'":
            inner = inner[1:-1]
        check_text(inner, depth + 1)
    bare = normalize_keep_quotes(cmd)
    # `& $x` / `. $x` / `& ('co'+'dex')` only where a command starts (not `py x.py . $S/out`)
    if re.search(r"(?:^|[;|({\r\n])\s*[&.](?!&)\s*[($]", bare):
        block("BLOCKED: a command run through a variable or computed name (`& $x`, `& ('co'+'dex')`) "
              "cannot be checked. Call the program by name.")
    global EFF_CWD
    for v in variants(cmd):
        EFF_CWD = START_CWD or ROOT
        for raw, toks in segments(v):
            check_protected_write(raw, toks)
            check_dynamic(raw)
            if toks and toks[0].lower() in CD_WORDS:
                args = [t for t in toks[1:] if t == "-" or not t.startswith("-")]
                # bare `cd` goes to the home folder; `cd -` / variables cannot be read -> None
                EFF_CWD = resolve_dir(EFF_CWD, args[0] if args else "~")
                continue
            if toks:
                check_tokens(toks)


def normalize_keep_quotes(cmd: str) -> str:
    """Text without quoted spans (so `echo "> docs/SPEC.md"` is not a write)."""
    return re.sub(r'"(?:[^"\\]|\\.)*"|\'[^\']*\'', " ", cmd)


WRITE_CMDS = {"set-content", "add-content", "out-file", "clear-content", "remove-item", "move-item",
              "copy-item", "rename-item", "new-item", "tee-object", "tee", "sc", "ac", "ri", "rm",
              "del", "erase", "mv", "cp", "move", "copy", "ren", "rename", "truncate", "dd",
              "install", "ln", "touch"}


def check_protected_write(raw: list[str], toks: list[str]) -> None:
    """Shell writes to a frozen file or the acceptance file (the flag is human-only): a
    write command naming the file, an in-place editor (`sed -i`, `perl -pi`), or a redirection
    into it. `git log --grep=rename -- <frozen file>` is a read and stays allowed."""
    hit = False
    for i, t in enumerate(raw):
        if re.fullmatch(r"\d*>>?", t) and i + 1 < len(raw) and is_protected_path(raw[i + 1]):
            hit = True
        elif re.fullmatch(r"\d*>>?\S+", t) and is_protected_path(t):
            hit = True
    if toks and any(is_protected_path(t) for t in toks[1:]):
        exe = exe_name(toks[0])
        low = [t.lower() for t in toks[1:]]
        if exe in WRITE_CMDS \
                or (exe == "sed" and any(t == "-i" or t.startswith(("-i", "--in-place")) for t in low)) \
                or (exe == "perl" and any(re.fullmatch(r"-\w*i\w*", t) for t in low)):
            hit = True
    if hit:
        block("BLOCKED: a shell command that writes a frozen file or the acceptance file "
              "(guard_config.json). Propose the change to the human instead (%s)." % RULES_DOC)


def check_dynamic(raw: list[str]) -> None:
    """Refuse constructs whose real command cannot be read from the text when a protected tool
    is involved: Start-Process, Invoke-Command, aliases, eval; and variable/computed command
    names (`& $c`, `& ('co'+'dex')`, `$c push`) anywhere."""
    if not raw:
        return
    words = [w.lower() for w in raw]
    first = words[0]
    # `$c push` where $c holds "git": only when a protected tool is named somewhere in the command
    # (PowerShell `foreach ($f in ...)` and similar stay allowed)
    if raw[0].startswith("$") and len(raw) > 1 and raw[1] not in ("=", "in") \
            and not _is_assignment(raw[0]) and PROTECTED_WORD_RE.search(RAW):
        block("BLOCKED: a command name held in a variable (`$c push`) cannot be checked. Call "
              "the program by name.")
    if first in DYNAMIC_FIRST and any(PROTECTED_WORD_RE.search(w) for w in words[1:]):
        block("BLOCKED: '%s' with %s cannot be checked by the hook. Run the program "
              "directly so its arguments are visible." % (raw[0], "/".join(TOOL_NAMES)))


def check_tokens(toks: list[str]) -> None:
    exe = exe_name(toks[0])
    if exe in ("powershell", "pwsh") and any(PS_ENCODED_RE.match(t) for t in toks[1:]):
        block("BLOCKED: powershell -EncodedCommand hides the command from review. Run the "
              "command directly instead.")
    if exe == "git":
        check_git(toks[1:])
    elif exe == "gh":
        check_gh(toks[1:])
    elif exe in LAUNCHER_ONLY:
        check_launcher_only(exe, toks[1:])


def _git_block(what: str) -> None:
    block("BLOCKED: 'git %s' is not allowed for Claude. Besides read-only git, Claude may run on "
          "a work branch: switch -c / switch <existing branch>, fetch %s, merge <branch>, "
          "add, commit, push -u %s <current>. Merging into a protected branch, rebase, reset, "
          "tag, force-push and PR merges are not Claude's here (%s). Give the human the "
          "exact commands instead." % (what, REMOTE, REMOTE, RULES_DOC))


def _list_form_ok(rest: list[str], flags: set, value_flags: set, positional_ok: bool) -> bool:
    i, pos = 0, []
    while i < len(rest):
        t = rest[i]
        name = t.split("=", 1)[0]
        if name in value_flags:
            i += 1 if "=" in t else 2
            continue
        if t.startswith("-"):
            if name not in flags:
                return False
        else:
            pos.append(t)
        i += 1
    return positional_ok or not pos


def check_git(args: list[str]) -> None:
    i, configs, cdirs, overrides = 0, [], [], []
    while i < len(args):
        t = args[i]
        if t in GIT_GLOBAL_VALUE_OPTS:
            if t in ("-c", "--config-env") and i + 1 < len(args):
                configs.append(args[i + 1])
            if t == "-C" and i + 1 < len(args):
                cdirs.append(args[i + 1])
            if t in ("--git-dir", "--work-tree", "--namespace", "--exec-path", "--super-prefix"):
                overrides.append(t)
            i += 2
            continue
        if t.startswith("--config-env="):
            configs.append(t.split("=", 1)[1])
        if t.split("=", 1)[0] in ("--git-dir", "--work-tree", "--namespace", "--exec-path",
                                  "--super-prefix", "--bare"):
            overrides.append(t.split("=", 1)[0])
        if t.startswith("-"):
            i += 1
            continue
        break
    sub = args[i].lower() if i < len(args) else ""
    rest = args[i + 1:]
    if any(c.lower().startswith("alias.") for c in configs):
        block("BLOCKED: 'git -c alias.*' defines a one-shot alias that can run any Git write "
              ".")
    unsafe = [c for c in configs if not GIT_SAFE_CONFIG_RE.match(c)]
    if unsafe:
        block("BLOCKED: 'git -c %s' can run a helper program (pager, editor, ssh, diff/textconv "
              "driver, hooks, ...). Only display settings are allowed with -c." % unsafe[0])
    lrest = [r.lower() for r in rest]
    bad = [r for r in lrest if r.split("=", 1)[0] in GIT_FORBIDDEN_OPTS or r.startswith("--output")]
    if sub == "grep":
        bad += [r for r in rest if re.fullmatch(r"-[A-Za-z]*O\S*", r)]
    if bad:
        block("BLOCKED: 'git %s %s' writes a file or runs a helper program (--output, --ext-diff, "
              "--textconv, grep -O, ...). Not allowed for Claude." % (sub, bad[0]))
    if sub == "reflog":
        if not rest or lrest[0] in ("show", "list", "exists") or rest[0].startswith("-"):
            return
        _git_block("reflog " + rest[0])
    if sub in ("add", "commit", "push", "switch", "checkout", "fetch", "merge"):
        if overrides or re.search(r"(?<![\w])(?:\$env:)?GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|"
                                  r"NAMESPACE|CONFIG\w*)\s*=", RAW, re.I):
            _git_block("%s with %s (Git-dir/work-tree overrides are not allowed for writes; run the "
                       "command in the project worktree)" % (sub, (overrides or ["GIT_* variable"])[0]))
        eff = EFF_CWD
        for d in cdirs:
            eff = resolve_dir(eff, d)
        check_git_feature_write(sub, rest, eff)
        return
    if sub == "" or sub in GIT_READONLY:
        return
    if sub == "branch":
        listing = "--list" in lrest or "-l" in lrest
        if _list_form_ok(rest, BRANCH_FLAGS, BRANCH_VALUE_FLAGS, listing):
            return
    elif sub == "tag":
        listing = "--list" in lrest or "-l" in lrest
        if _list_form_ok(rest, TAG_FLAGS, TAG_VALUE_FLAGS, listing):
            return
    elif sub == "remote":
        if not rest or lrest in (["-v"], ["--verbose"]) or lrest[:1] in (["show"], ["get-url"]):
            return
    elif sub == "config":
        reads = {"--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list", "-l"}
        flags = [r.split("=", 1)[0] for r in lrest if r.startswith("-")]
        words = [r for r in lrest if not r.startswith("-")]
        if words[:1] in (["get"], ["list"]) and not any(
                f in ("--add", "--replace-all", "--unset", "--unset-all", "--edit", "-e") for f in flags):
            return  # git 2.46+ `git config get/list`
        if any(f in reads for f in flags) and all(f in CONFIG_READ_FLAGS for f in flags):
            return
    elif sub == "stash":
        if lrest[:1] in (["list"], ["show"]):
            return
    elif sub in ("worktree", "notes"):
        if lrest[:1] in (["list"], ["show"]):
            return
    elif sub == "submodule":
        if lrest[:1] in (["status"], ["summary"]) or not rest:
            return
    _git_block(" ".join([sub] + rest[:2]))


FEATURE_BRANCH_RE = re.compile(r"^(?!-)[A-Za-z0-9._/-]+$")


def _git_out(d: str, *args: str) -> str:
    try:
        return subprocess.run(["git", "-C", d] + list(args), capture_output=True, text=True,
                              timeout=5, check=True).stdout.strip()
    except Exception:
        return "?"


def _require_feature_branch(what: str, eff) -> str:
    """The branch of the worktree the command really runs in (hook cwd, `cd`, `git -C`) must be a
    feature branch, and that worktree must be this project (found in review: `git -C <main-worktree>
    commit` used to be checked against the project root only)."""
    if eff is None:
        block("BLOCKED: 'git %s' after a `cd`/`-C` whose target cannot be read from the text. Run it "
              "in the project worktree with a literal path." % what)
    top = _git_out(eff, "rev-parse", "--show-toplevel")
    # compare Git's own answer for both sides: the project path may be a Windows 8.3 short name
    # (CI: C:\Users\RUNNER~1\...) while Git reports the long form
    root_top = _git_out(ROOT, "rev-parse", "--show-toplevel")
    if top in ("", "?") or root_top in ("", "?") or \
            os.path.normcase(os.path.abspath(top)) != os.path.normcase(os.path.abspath(root_top)):
        block("BLOCKED: 'git %s' would run in '%s', not in this project's worktree. Claude may write "
              "only to this project's work branches." % (what, top or eff))
    branch = _git_out(eff, "branch", "--show-current")
    if branch.lower() in PROTECTED_BRANCHES or branch in ("", "?"):
        block("BLOCKED: 'git %s' on '%s'. Claude may commit/push only on a work branch (never a "
              "protected branch or a detached HEAD). Create one first: git switch -c <branch> "
              "(%s)." % (what, branch or "detached HEAD", RULES_DOC))
    return branch


def _options_ok(rest: list[str], short_flags: str, short_value: str, long_flags: set,
                long_value: set) -> tuple:
    """Allowlist parser: bundled short options (`-am msg`, `-vf`) are split into letters and every
    letter must be allowed; long options must match exactly (no abbreviations like `--forc`).
    Returns (bad_option or None, positionals)."""
    i, pos = 0, []
    while i < len(rest):
        t = rest[i]
        if t == "--":
            pos += rest[i + 1:]
            break
        if t.startswith("--"):
            name = t.split("=", 1)[0]
            if name in long_value:
                i += 1 if "=" in t else 2
                continue
            if name not in long_flags:
                return t, pos
        elif t.startswith("-") and len(t) > 1:
            letters = t[1:]
            for k, ch in enumerate(letters):
                if ch in short_value:
                    if k == len(letters) - 1:
                        i += 1  # value is the next token
                    break      # the rest of the token is the value
                if ch not in short_flags:
                    return t, pos
        else:
            pos.append(t)
        i += 1
    return None, pos


GIT_REF_RE = re.compile(r"^(?![-+])[A-Za-z0-9._/-]+$")


def _git_ok(d: str, *args: str) -> bool:
    try:
        return subprocess.run(["git", "-C", d] + list(args), capture_output=True, text=True,
                              timeout=5).returncode == 0
    except Exception:
        return False


def _check_git_fetch(rest: list[str]) -> None:
    """`git fetch [<remote> [<branch>...]]` only updates remote-tracking refs. Refspecs with `:` or `+` could overwrite local branches, so
    only plain branch names are allowed; no --all, other remotes or --upload-pack."""
    bad, pos = _options_ok(rest, "pqv", "", {"--prune", "--quiet", "--verbose", "--no-tags"},
                           set())
    if bad:
        _git_block("fetch %s (allowed: `git fetch [-p|--prune] [-q] [-v] [%s [<branch>...]]`)"
                   % (bad, REMOTE))
    if pos and pos[0] != REMOTE:
        _git_block("fetch %s (only the `%s` remote is allowed)" % (pos[0], REMOTE))
    for r in pos[1:]:
        if not GIT_REF_RE.match(r):
            _git_block("fetch <remote> %s (plain branch names only; refspecs with `:` or `+` can "
                       "overwrite local branches)" % r)


def check_git_feature_write(sub: str, rest: list[str], eff=None) -> None:
    """Claude may
    create a work branch, add, commit and push it, and open the PR. Merge, rebase, reset, tag,
    force-push, pushing to or deleting other branches stay human-only. Options are ALLOWLISTED
    (found in review: `git push -vf`, `--branches` passed the old deny list)."""
    if eff is None and sub not in ("switch", "checkout"):
        eff = None
    if sub == "fetch":
        _check_git_fetch(rest)
        return
    if sub == "switch" and rest and not any(r in ("-c", "-b", "--create") for r in rest):
        # switch to an existing feature branch with a clean working tree only, so
        # another thread's uncommitted work in this shared folder is never carried along.
        bad, pos = _options_ok(rest, "q", "", {"--quiet"}, set())
        if bad or len(pos) != 1:
            _git_block("switch %s (only `git switch [-q] <existing-feature-branch>`; no --force, "
                       "--discard-changes, --merge or --detach)" % (bad or " ".join(pos)))
        name = pos[0]
        if eff is None:
            block("BLOCKED: 'git switch' after a `cd`/`-C` whose target cannot be read from the "
                  "text. Run it in the project worktree with a literal path.")
        if name.lower() in PROTECTED_BRANCHES or not GIT_REF_RE.match(name) or \
                not _git_ok(eff, "show-ref", "--verify", "--quiet", "refs/heads/" + name):
            _git_block("switch %s (only an existing local feature branch, never main/master)" % name)
        dirty = _git_out(eff, "status", "--porcelain", "--untracked-files=no")
        if dirty:
            block("BLOCKED: 'git switch %s' with uncommitted changes in the working tree. They may "
                  "belong to another thread working in this folder; commit them on their own branch "
                  "first (or ask the human)." % name)
        return
    if sub in ("switch", "checkout"):
        create = [i for i, r in enumerate(rest) if r in ("-c", "-b", "--create")]
        if not create or create[0] + 1 >= len(rest):
            _git_block(sub + " " + " ".join(rest[:2]) + " (only `git switch -c <new-feature-branch>` "
                       "is allowed)")
        name = rest[create[0] + 1]
        others = [r for i, r in enumerate(rest) if i not in (create[0], create[0] + 1)]
        if name.lower() in PROTECTED_BRANCHES or not FEATURE_BRANCH_RE.match(name) or \
                any(o.startswith("-") for o in others) or len(others) > 1:
            _git_block("%s -c %s (new feature branch name only, optionally a start point; "
                       "not main/master, no other options)" % (sub, name))
        return
    branch = _require_feature_branch(sub, eff)
    if sub == "merge":
        # merge origin/main (or another feature branch) INTO the current feature
        # branch; --abort/--continue for conflicts. Merging into main/master stays human-only
        # (_require_feature_branch), and so does merging a PR (gh pr merge).
        bad, pos = _options_ok(rest, "qv", "m", {"--no-edit", "--no-ff", "--ff", "--ff-only",
                                                 "--quiet", "--verbose", "--stat", "--no-stat",
                                                 "--abort", "--continue"}, {"--message"})
        if bad:
            _git_block("merge %s (allowed: --no-edit, --no-ff, --ff-only, -m, -q, -v, --abort, "
                       "--continue; no strategies, --allow-unrelated-histories or --squash)" % bad)
        if any(r in ("--abort", "--continue") for r in rest):
            if len(rest) != 1:
                _git_block("merge %s (use `git merge --abort` or `git merge --continue` alone)"
                           % " ".join(rest))
            return
        if len(pos) != 1 or not GIT_REF_RE.match(pos[0]):
            _git_block("merge %s (exactly one branch, e.g. `git merge --no-edit origin/main`)"
                       % (" ".join(pos) or "<no branch>"))
        return
    if sub == "add":
        bad, _ = _options_ok(rest, "AuvnN", "", {"--all", "--update", "--verbose", "--dry-run",
                                                  "--intent-to-add"}, set())
        if bad:
            _git_block("add %s (allowed: -A/--all, -u, -v, -n, -N; never -f/--force)" % bad)
        return
    if sub == "commit":
        bad, _ = _options_ok(rest, "asqv", "mF", {"--all", "--signoff", "--quiet", "--verbose",
                                                  "--no-edit"}, {"--message", "--file"})
        if bad:
            _git_block("commit %s (allowed: -m/--message, -F/--file, -a, -s, -q, -v, --no-edit; "
                       "no --amend, "
                       "--no-verify/-n, --fixup, abbreviations)" % bad)
        return
    # push: exactly `git push [-u|--set-upstream] <remote> <current work branch>`
    bad, pos = _options_ok(rest, "u", "", {"--set-upstream"}, set())
    if bad:
        _git_block("push %s (only `git push [-u] %s %s` is allowed; force, --all/--branches, "
                   "--tags, --delete, ... are human-only)" % (bad, REMOTE, branch))
    if pos != [REMOTE, branch]:
        _git_block("push %s (only `git push [-u] %s %s` is allowed)" % (" ".join(pos) or "<no "
                   "remote/branch>", REMOTE, branch))


GH_FEATURE_WRITES = {("pr", "create"), ("pr", "edit"), ("pr", "comment")}


def check_gh(args: list[str]) -> None:
    if is_pinned_merge(args):
        return
    words, i = [], 0
    while i < len(args):
        t = args[i]
        if t in GH_GLOBAL_VALUE_OPTS:
            i += 2
            continue
        if not t.startswith("-"):
            words.append(t.lower())
        i += 1
    help_flags = ("--help", "-h", "--version")
    if any(a in help_flags for a in args) and all(a in help_flags or not a.startswith("-") for a in args) \
            and len(words) <= 3:
        return  # `gh pr merge --help`; not `gh pr merge 3 --squash --help` or `--body --help`
    if words[:1] == ["help"]:
        return
    if words[:1] == ["api"]:
        check_gh_api(args[args.index(next(a for a in args if a.lower() == "api")) + 1:])
        return
    if (len(words) <= 1 and (words[:1] or [""])[0] in GH_SINGLE_READONLY) or tuple(words[:2]) in GH_READONLY:
        return
    if tuple(words[:2]) in GH_FEATURE_WRITES:
        # Claude opens/updates PRs and comments (e.g. "@codex review");
        # merge, close, review approval, ready-for-review and releases stay human-only
        if any(a.split("=", 1)[0] in ("--base", "-B") for a in args) and \
                any(v.lower() in PROTECTED_BRANCHES for v in args[1:] if not v.startswith("-")) and \
                words[:2] == ["pr", "edit"]:
            pass  # changing a PR's base to main is fine; merging is still human
        return
    block("BLOCKED: 'gh %s' is not on the read-only allowlist. Publishing or changing GitHub "
          "state (merge, close, review, releases, aliases, ...) is not Claude's here (%s). "
          "Draft the text and let the human (or the merge procedure) do it."
          % (" ".join(words[:2]), RULES_DOC))


SHA_RE = re.compile(r"[0-9a-f]{40}")


def pinned_merge_forms(n: str, sha: str) -> list:
    """The only two merge commands, as exact text (host, repository, method and SHA pinned)."""
    return ["gh pr merge %s --repo github.com/%s --merge --match-head-commit %s" % (n, MERGE_REPO, sha),
            "gh api --hostname github.com -X PUT repos/%s/pulls/%s/merge -f merge_method=merge -f sha=%s"
            % (MERGE_REPO, n, sha)]


def is_pinned_merge(args: list[str]) -> bool:
    """OPS-002 (Codex A1 #1, A2 #1/#2): a merge passes only when the WHOLE tool command, as typed,
    is one of pinned_merge_forms() with a PR number and a 40-hex SHA. No wrapper, prefix, pipe,
    chain, xargs, quoting or extra whitespace: anything else falls through to the normal block."""
    if not (CLAUDE_MERGES and MERGE_REPO) or len(args) not in (8, 10):
        return False
    n = args[2] if args[:2] == ["pr", "merge"] else (args[5].split("/")[-2] if len(args) == 10 and args[5].count("/") == 5 else "")
    sha = args[-1][4:] if args[-1].startswith("sha=") else args[-1]
    if not (re.fullmatch(r"[1-9][0-9]{0,6}", n) and SHA_RE.fullmatch(sha)):
        return False
    return TOP_CMD in pinned_merge_forms(n, sha) and ("gh " + " ".join(args)) == TOP_CMD


GH_API_VALUE_FLAGS = {"-H", "--header", "-q", "--jq", "-t", "--template", "--cache",
                      "--hostname", "-p", "--preview"}
GH_API_BODY_FLAGS = {"-f", "-F", "--field", "--raw-field", "--input"}


def check_gh_api(toks: list[str]) -> None:
    """`gh api` is read-only here: effective method must be GET/HEAD. gh switches to POST
    when any -f/-F/--field/--raw-field/--input is given, and GraphQL is always POST."""
    method, has_body, endpoint, i = None, False, None, 0
    while i < len(toks):
        t = toks[i]
        if t in ("-X", "--method"):
            method = toks[i + 1] if i + 1 < len(toks) else ""
            i += 2
            continue
        if t.startswith("--method="):
            method = t.split("=", 1)[1]
        elif re.fullmatch(r"-X.+", t):
            method = t[2:]
        elif t in GH_API_BODY_FLAGS:
            has_body = True
            i += 2
            continue
        elif t.startswith(("--field=", "--raw-field=", "--input=")) or re.fullmatch(r"-[fF].+", t):
            has_body = True
        elif t in GH_API_VALUE_FLAGS:
            i += 2
            continue
        elif not t.startswith("-") and endpoint is None:
            endpoint = t
        i += 1
    effective = (method or ("POST" if has_body else "GET")).upper()
    if effective not in ("GET", "HEAD") or (endpoint or "").lower().strip("/") == "graphql":
        block(
            "BLOCKED: 'gh api' call that is not a plain read (effective method %s%s). GitHub "
            "writes through `gh api` are refused; explicit GET reads are allowed."
            % (effective, ", GraphQL" if (endpoint or "").lower().strip("/") == "graphql" else "")
        )


def check_launcher_only(exe: str, args: list[str]) -> None:
    """Tools in config `launcher_only_tools` are never launched directly: Claude's hooks do not
    apply inside them, so a reviewed launcher script pins their model, sandbox, folders and
    environment. Only `--help`/`--version` may be run directly."""
    if args and all(a in ("-h", "--help", "-V", "-v", "--version") for a in args):
        return
    block("BLOCKED: direct `%s` launch. %s" % (exe, LAUNCHER_ONLY.get(exe) or
                                               "Use the reviewed launcher script instead."))


MERGE_WORD_RE = re.compile(r"merge", re.I)


def _merge_like(raw: str) -> bool:
    """`merge` in the raw text, or a JSON \\u escape that could hide it (OPS-002, Codex A3 #2)."""
    return bool(MERGE_WORD_RE.search(raw) or "\\u" in raw)


def main() -> None:
    try:
        raw = sys.stdin.read()
    except Exception:
        # the request could not even be read: refuse it (OPS-002, Codex A4 #1)
        block("BLOCKED: the guard could not read this request, so it is refused (fail closed).")
    try:
        data = json.loads(raw)
        if not isinstance(data, dict) or not isinstance(data.get("tool_name"), str) \
                or not isinstance(data.get("tool_input"), dict):
            raise ValueError("payload does not have the expected shape")
        tool = data.get("tool_name", "")
    except Exception:
        # unreadable payload: fail open, except when it mentions a merge (OPS-002, Codex A2 #3)
        if _merge_like(raw):
            block("BLOCKED: the guard could not read this request and it mentions a merge, so "
                  "it is refused (fail closed).")
        return
    try:
        if tool in WRITE_TOOLS:
            check_write(data)
        elif tool in SHELL_TOOLS:
            check_shell(data)
    except SystemExit:
        raise
    except Exception:
        # fail open, except for a shell request that mentions a merge in any form (OPS-002, Codex A1 #2, A2 #3)
        if tool in SHELL_TOOLS and _merge_like(raw):
            block("BLOCKED: the guard could not check this merge-like command, so it is refused "
                  "(fail closed). Use the exact merge form in docs/MERGE_PROCEDURE.md.")
        return


if __name__ == "__main__":
    main()
