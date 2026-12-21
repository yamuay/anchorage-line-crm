<#
.SYNOPSIS
  Trusted launcher for one Grok critique of a SANITIZED SUMMARY (OPS-001). The only way Claude may
  start Grok (.claude/hooks/guard.py refuses direct `grok` launches).

.DESCRIPTION
  - The prompt file must be OUTSIDE the repository, at most 16000 characters, have exactly
    "# SANITIZED SUMMARY" as its first line and contain no code fences. (A speed bump, not proof:
    Claude must still write a summary with no source code, secrets, child/parent data or unpublished
    place ids.) The validated bytes are copied once into a private run directory, hashed, and that
    same copy is what Grok reads.
  - Runs in a fresh GUID directory outside the repository (so .grok/config.toml, .claude settings and
    project files are not loaded) with GROK_CLAUDE/CURSOR/CODEX_MCPS_ENABLED=false (no user-level MCP
    servers imported from other tools), --permission-mode default, --max-turns 1, no web search,
    no subagents, no memory. Grok's own user-level tool inventory is NOT verified by this script.
  - Writes nothing inside the repository. Prints a JSON summary with SHA-256 hashes.
  This is a fence against mistakes, not a security boundary.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-grok-critique.ps1 -PromptFile C:\Users\me\AppData\Local\Temp\grok_summary.md
#>
param(
  [Parameter(Mandatory = $true)][string]$PromptFile,
  [string]$OutDir = (Join-Path $env:TEMP 'anchorage-line-crm-grok-critique')
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'launcher-common.ps1')
$repo = Get-RepoRoot $PSScriptRoot

if (-not (Test-Path -LiteralPath $PromptFile -PathType Leaf)) { throw "PromptFile not found: $PromptFile" }
$PromptFile = (Resolve-Path -LiteralPath $PromptFile).Path
Assert-Outside $PromptFile $repo 'PromptFile'

# read the bytes once; validate and stage exactly those bytes (Codex A4 #7)
$bytes = [IO.File]::ReadAllBytes($PromptFile)
$text = (New-Object Text.UTF8Encoding($false, $true)).GetString($bytes)
if ($text.Length -gt 16000) { throw "PromptFile is $($text.Length) chars; a sanitized summary must be <= 16000." }
$firstLine = ($text -split "`r?`n", 2)[0].TrimStart([char]0xFEFF)
if ($firstLine -cne '# SANITIZED SUMMARY') { throw 'The first line must be exactly "# SANITIZED SUMMARY".' }
if ($text -match '```') { throw 'PromptFile contains a code fence; send a summary, not code.' }

$OutDir = [IO.Path]::GetFullPath($OutDir)
Assert-Outside $OutDir $repo 'OutDir'   # check before creating anything (Codex OPS-001-A1 finding 6)
[void][IO.Directory]::CreateDirectory($OutDir)
$run = New-RunDirectory $OutDir 'grok'
$empty = Join-Path $run 'cwd'
[void][IO.Directory]::CreateDirectory($empty)
$staged = Join-Path $run 'prompt.md'
New-ExclusiveFile $staged $bytes
$stagedSha = Get-Sha $staged
$result = Join-Path $run 'result.json'; $err = Join-Path $run 'stderr.log'

$grok = Join-Path $env:USERPROFILE '.grok\bin\grok.exe'
if (-not (Test-Path -LiteralPath $grok)) { throw "grok.exe not found: $grok" }

# controlled child environment: no user-level MCP servers imported from other tools
$env:GROK_CLAUDE_MCPS_ENABLED = 'false'
$env:GROK_CURSOR_MCPS_ENABLED = 'false'
$env:GROK_CODEX_MCPS_ENABLED = 'false'

$argList = @('--prompt-file', "`"$staged`"", '--output-format', 'json', '--cwd', "`"$empty`"",
  '--max-turns', '1', '--permission-mode', 'default', '--disable-web-search', '--no-subagents', '--no-memory')
$exit = $null
try {
  $p = Start-Process -FilePath $grok -ArgumentList $argList -WorkingDirectory $empty `
    -RedirectStandardOutput $result -RedirectStandardError $err -NoNewWindow -Wait -PassThru
  $exit = $p.ExitCode
} catch {
  $exit = -1
  Set-Content -LiteralPath (Join-Path $run 'launcher-error.txt') -Value $_.ToString() -Encoding UTF8
}

[ordered]@{
  prompt_source = $PromptFile; staged_prompt = $staged; staged_prompt_sha256 = $stagedSha
  staged_unchanged_after_run = ((Get-Sha $staged) -eq $stagedSha); prompt_chars = $text.Length
  run_dir = $run; cwd = $empty; files_created_in_cwd = @(Get-ChildItem -Force -LiteralPath $empty -ErrorAction SilentlyContinue).Count
  exit_code = $exit; result = $result; result_sha256 = (Get-Sha $result); stderr = $err; stderr_sha256 = (Get-Sha $err)
} | ConvertTo-Json
exit $exit
