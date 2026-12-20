#!/usr/bin/env python3
"""Print the MCP server names defined in a Codex config.toml as a JSON list (used by
scripts/run-codex-review.ps1 to switch user-level servers off for a review run).

Uses a real TOML parser (tomllib), so every valid form is seen: [mcp_servers.x], [mcp_servers."x"],
sub-tables only ([mcp_servers.x.env]), inline tables, quoted root keys ("mcp_servers" = {...}),
trailing comments. Exits non-zero (fail closed) if the file cannot be parsed or `mcp_servers` is
not a table of tables.

Usage: py -3 -I scripts/list-codex-mcp-servers.py <config.toml>
"""
import json
import sys
import tomllib


def main() -> int:
    try:
        with open(sys.argv[1], "rb") as f:
            data = tomllib.load(f)
    except Exception as e:  # unreadable or invalid TOML -> the launcher must stop
        print("cannot parse %s: %s" % (sys.argv[1], e), file=sys.stderr)
        return 2
    servers = data.get("mcp_servers", {})
    if not isinstance(servers, dict) or not all(isinstance(v, dict) for v in servers.values()):
        print("unexpected mcp_servers shape in %s" % sys.argv[1], file=sys.stderr)
        return 3
    print(json.dumps(sorted(servers)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
