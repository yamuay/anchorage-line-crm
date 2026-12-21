<#
.SYNOPSIS
  Trusted launcher for one Codex review (/team-cycle). The only way Claude may start Codex
  (.claude/hooks/guard.py refuses direct `codex` launches).

.DESCRIPTION
  Pins: model gpt-6.2-sol with reasoning effort medium (set only for this run with
  `-c model_reasoning_effort=medium`; the user-level ~/.codex/config.toml is not changed),
  `-s read-only`, `--ephemeral`, project directory = this repository,
  prompt on stdin from a file OUTSIDE the repository, and a child environment without CODEX_HOME.
  Each FeatureId+Attempt can be reserved only once (exclusive reservation file); every run gets a
  fresh GUID directory outside the repository for result/stdout/stderr. User-level MCP servers in
  ~/.codex/config.toml are switched off for the run; an MCP definition the script cannot parse
  makes it stop (fail closed). Writes nothing inside the repository. Prints a JSON summary.
  This is a fence against mistakes, not a security boundary: anyone who can edit this file can
  change it, so changes to it must be reviewed.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-codex-review.ps1 -FeatureId OPS-001 -Attempt 1 -PromptFile C:\Users\me\AppData\Local\Temp\codex_prompt_OPS-001_A1.txt
#>
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[A-Z]+(-[A-Z0-9]+)+$')][string]$FeatureId,
  [Parameter(Mandatory = $true)][ValidateRange(1, 10)][int]$Attempt  # cap raised 4 -> 10 by the owner (Ryota 2026-12-21: "上限を10回にして続けてください。"),
  [Parameter(Mandatory = $true)][string]$PromptFile,
  [string]$OutDir = (Join-Path $env:TEMP 'anchorage-line-crm-codex-review')
)
# Model and reasoning effort are fixed constants in launcher-common.ps1 ($CodexReviewModel,
# $CodexReviewEffort); they cannot be passed on the command line (owner decisions 2026-11-22/23).
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'launcher-common.ps1')
$repo = Get-RepoRoot $PSScriptRoot

if (-not (Test-Path -LiteralPath $PromptFile -PathType Leaf)) { throw "PromptFile not found: $PromptFile" }
$PromptFile = (Resolve-Path -LiteralPath $PromptFile).Path
Assert-Outside $PromptFile $repo 'PromptFile'
$OutDir = [IO.Path]::GetFullPath($OutDir)
Assert-Outside $OutDir $repo 'OutDir'   # check before creating anything (Codex OPS-001-A1 finding 6)
[void][IO.Directory]::CreateDirectory($OutDir)

# one reservation per FeatureId + attempt, never reused (Codex A4 #10). The ledger lives in a FIXED
# place, independent of -OutDir, so changing -OutDir cannot re-reserve an attempt (PR #3 review).
$ledger = Join-Path $env:LOCALAPPDATA 'anchorage-line-crm\codex-reservations'
Assert-Outside $ledger $repo 'Reservation ledger'
[void][IO.Directory]::CreateDirectory($ledger)
$reservation = Join-Path $ledger ("{0}-A{1}.reserved" -f $FeatureId, $Attempt)
try { New-ExclusiveFile $reservation ([Text.Encoding]::UTF8.GetBytes((Get-Date -Format o))) }
catch { throw "Attempt $FeatureId-A$Attempt was already reserved ($reservation). Use the next attempt number (cap 10)." }
$run = New-RunDirectory $OutDir ("{0}_A{1}" -f $FeatureId, $Attempt)
$result = Join-Path $run 'result.md'; $log = Join-Path $run 'stdout.log'; $err = Join-Path $run 'stderr.log'

$codex = Get-ChildItem -Path (Join-Path $env:USERPROFILE '.cursor\extensions') -Filter codex.exe -Recurse -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match 'openai\.chatgpt-[^\\]+\\bin\\windows-x86_64\\codex\.exe$' } |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $codex) { throw 'codex.exe not found under ~/.cursor/extensions/openai.chatgpt-*/bin/windows-x86_64/' }

# switch off user-level MCP servers. The config is read with a real TOML parser
# (scripts/list-codex-mcp-servers.py, Python tomllib), so every valid TOML form is seen (quoted root
# keys, inline tables, sub-tables only, trailing comments - PR #3 review). Any parse problem, a
# missing Python, or an unusual server name stops the launch (fail closed).
$projectServers = @()  # this project gives Codex no MCP servers
$userConfig = Join-Path $env:USERPROFILE '.codex\config.toml'
# Codex OPS-001-A1 finding 4: MCP servers defined in the project's own .codex/config.toml are switched off
# too (Claude can edit that file), so no MCP server from either config is reachable in a review run.
$names = Get-CodexMcpServerNamesFromConfigs @($userConfig, (Join-Path $repo '.codex\config.toml')) $PSScriptRoot
$disable = Get-CodexMcpDisableArgs $names $projectServers  # duplicates are harmless; no case-folding dedupe

# controlled child environment
Remove-Item Env:CODEX_HOME -ErrorAction SilentlyContinue

$argList = Get-CodexExecArgs $disable $repo $result
$headSha = (& git -C $repo rev-parse HEAD) 2>$null
$exit = $null
try {
  $p = Start-Process -FilePath $codex.FullName -ArgumentList $argList -WorkingDirectory $repo `
    -RedirectStandardInput $PromptFile -RedirectStandardOutput $log -RedirectStandardError $err `
    -NoNewWindow -Wait -PassThru
  $exit = $p.ExitCode
} catch {
  $exit = -1
  Set-Content -LiteralPath (Join-Path $run 'launcher-error.txt') -Value $_.ToString() -Encoding UTF8
}

[ordered]@{
  feature_id = $FeatureId; attempt = $Attempt; reservation = $reservation; run_dir = $run
  model = $CodexReviewModel; reasoning_effort = $CodexReviewEffort; sandbox = 'read-only'
  mcp_disable_overrides = @($disable | Where-Object { $_ -ne '-c' })  # user + project config (Codex OPS-001-A3 P2)
  head = $headSha; codex = $codex.FullName; prompt_file = $PromptFile; prompt_sha256 = (Get-Sha $PromptFile)
  exit_code = $exit
  result = $result; result_sha256 = (Get-Sha $result)
  log = $log; log_sha256 = (Get-Sha $log); stderr = $err; stderr_sha256 = (Get-Sha $err)
  missing = @(@($result, $log, $err) | Where-Object { -not (Test-Path -LiteralPath $_) })
} | ConvertTo-Json
exit $exit
