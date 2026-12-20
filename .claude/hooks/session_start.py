#!/usr/bin/env python3
"""SessionStart context (generic harness template).

Prints a short status block that Claude Code adds to the session context.
Read-only: it only runs `git branch` / `git status` and reads guard_config.json.
"""
from __future__ import annotations

import json
import os
import subprocess

root = os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
here = os.path.dirname(os.path.abspath(__file__))


def git(*args: str) -> str:
    try:
        return subprocess.run(
            ["git", "-C", root, *args], capture_output=True, text=True, timeout=5
        ).stdout.strip()
    except Exception:
        return "?"


try:
    with open(os.path.join(here, "guard_config.json"), encoding="utf-8") as f:
        cfg = json.load(f)
except Exception:
    cfg = {}
protected = [str(b).lower() for b in (cfg.get("protected_branches") or ["main", "master"])]
rules_doc = cfg.get("rules_doc") or "CLAUDE.md"

branch = git("branch", "--show-current") or "(detached)"
dirty = len([l for l in git("status", "--short").splitlines() if l.strip()])

lines = ["[harness] branch=%s  uncommitted=%d" % (branch, dirty)]
if branch.lower() in protected or branch == "(detached)":
    lines.append(
        "WARNING: on %s. Edits in this repo are blocked by .claude/hooks/guard.py. "
        "Create a work branch first: git switch -c <branch>." % branch
    )
if dirty:
    lines.append(
        "NOTE: the working tree has uncommitted changes. They may belong to another session "
        "that shares this folder: run `git status` and do not carry them onto another branch."
    )
lines.append(
    "Rules in force (%s): one task per branch/PR; never push to a protected branch, force-push, "
    "rebase, reset or tag; the merge follows the merge procedure; acceptance flags are set by "
    "the human only; confirm before irreversible external actions; report test results as "
    "PASS / FAIL / NOT RUN with evidence." % rules_doc
)
print("\n".join(lines))
