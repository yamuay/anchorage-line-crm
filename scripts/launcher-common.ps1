# Shared helpers for the trusted launchers (run-codex-review.ps1, run-grok-critique.ps1). Copied from anchorage-smash-studio (OPS-002 A4).
# Dot-sourced by those scripts only.

function Get-RepoRoot([string]$scriptRoot) {
  return (Resolve-Path (Join-Path $scriptRoot '..')).Path.TrimEnd('\')
}

# Reject a path if it or any existing ancestor is a reparse point (junction / symlink): the spelling
# could then hide a location inside the repository (Codex A4 #6).
function Assert-NoReparsePoint([string]$path) {
  $cur = [IO.Path]::GetFullPath($path)
  while ($cur) {
    if (Test-Path -LiteralPath $cur) {
      $item = Get-Item -LiteralPath $cur -Force
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Refusing a path through a junction/symlink: $cur"
      }
    }
    $parent = Split-Path -Path $cur -Parent
    if (-not $parent -or $parent -eq $cur) { break }
    $cur = $parent
  }
}

function Test-Inside([string]$path, [string]$dir) {
  $p = [IO.Path]::GetFullPath($path).TrimEnd('\')
  return ($p -eq $dir) -or $p.StartsWith($dir + '\', [StringComparison]::OrdinalIgnoreCase)
}

function Assert-Outside([string]$path, [string]$repo, [string]$what) {
  Assert-NoReparsePoint $path
  if (Test-Inside $path $repo) { throw "$what must be outside the repository: $path" }
}

# Atomically create a new, never-reused file (FileMode.CreateNew fails if it exists).
function New-ExclusiveFile([string]$path, [byte[]]$bytes) {
  $fs = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try { if ($bytes) { $fs.Write($bytes, 0, $bytes.Length) } } finally { $fs.Dispose() }
}

# A fresh run directory whose name cannot collide (GUID) plus an exclusive marker file in it.
function New-RunDirectory([string]$outDir, [string]$prefix) {
  $dir = Join-Path $outDir ("{0}_{1}_{2}" -f $prefix, (Get-Date -Format 'yyyyMMdd-HHmmss'), [guid]::NewGuid().ToString('N'))
  [void][IO.Directory]::CreateDirectory($dir)
  New-ExclusiveFile (Join-Path $dir '.run') ([Text.Encoding]::UTF8.GetBytes((Get-Date -Format o)))
  return $dir
}

function Get-Sha([string]$f) {
  if ($f -and (Test-Path -LiteralPath $f)) { return (Get-FileHash -Algorithm SHA256 -LiteralPath $f).Hash.ToLower() }
  return $null
}


# Server names defined in a Codex config.toml, read with a real TOML parser (Python tomllib via
# scripts/list-codex-mcp-servers.py). Throws (fail closed) on any problem.
function Read-CodexMcpServerNames([string]$configPath, [string]$scriptRoot) {
  $lister = Join-Path $scriptRoot 'list-codex-mcp-servers.py'
  $py = Get-Command py -ErrorAction SilentlyContinue
  if ($py) { $pyArgs = @('-3', '-I', $lister, $configPath) }
  else {
    $py = Get-Command python -ErrorAction SilentlyContinue
    $pyArgs = @('-I', $lister, $configPath)
  }
  if (-not $py) { throw "Python is needed to read $configPath safely. Stopping (fail closed)." }
  $json = & $py.Source @pyArgs
  if ($LASTEXITCODE -ne 0 -or -not $json) { throw "Could not read MCP servers from $configPath (exit $LASTEXITCODE). Stopping (fail closed)." }
  # PowerShell 5.1 returns a JSON array as one pipeline object; unroll it explicitly
  $parsed = ConvertFrom-Json -InputObject ($json -join "`n")
  return , @($parsed | ForEach-Object { $_ })
}

# Server names from several Codex configs (missing files skipped), as ONE flat string list.
# Read-CodexMcpServerNames returns its array wrapped (`, @(...)`), so `+= @(...)` would nest it and
# Get-CodexMcpDisableArgs would see 'a b' as one name (OPS-001-A2 launch stopped on this).
function Get-CodexMcpServerNamesFromConfigs([string[]]$configPaths, [string]$scriptRoot) {
  $out = New-Object System.Collections.Generic.List[string]
  foreach ($cfg in $configPaths) {
    if ($cfg -and (Test-Path -LiteralPath $cfg)) {
      foreach ($n in @(Read-CodexMcpServerNames $cfg $scriptRoot)) { foreach ($x in @($n)) { $out.Add([string]$x) } }
    }
  }
  return , $out.ToArray()
}

# `-c mcp_servers.<name>.enabled=false` for every server that is not one of the project servers.
# TOML keys are case-sensitive, so the comparison is too (-cnotcontains): a user-level server named
# `roblox_studio` or `BLENDER` is a different server and is switched off (PR #3 review follow-up).
function Get-CodexMcpDisableArgs([string[]]$names, [string[]]$projectServers) {
  $out = @()
  foreach ($n in $names) {
    if ($n -cnotmatch '^[A-Za-z0-9_-]+$') { throw "Cannot safely disable MCP server '$n' (unusual name). Stopping." }
    if ($projectServers -cnotcontains $n) { $out += @('-c', "mcp_servers.$n.enabled=false") }
  }
  return , $out
}

# Codex review run: model and reasoning effort are FIXED here and cannot be passed on the command
# line. Owner decisions: model "sol" (2026-11-22) -> gpt-6.2-sol; reasoning effort lowered from the
# user-level default (high) to medium for reviews only (2026-11-23). The user-level
# ~/.codex/config.toml is not changed; the effort is set per run with `-c`.
$CodexReviewModel = 'gpt-6.2-sol'
$CodexReviewEffort = 'medium'

# Arguments for the Codex `exec` run. Throws if a model/effort other than the approved values is
# used, so a stray change is caught by scripts/test-launchers.ps1 and CI.
function Get-CodexExecArgs([string[]]$disableArgs, [string]$repoPath, [string]$resultPath,
                           [string]$model = $CodexReviewModel, [string]$effort = $CodexReviewEffort) {
  if ($model -cne 'gpt-6.2-sol') { throw "Codex review model is pinned to gpt-6.2-sol (got '$model')." }
  if ($effort -cne 'medium') { throw "Codex review reasoning effort is pinned to medium (got '$effort')." }
  return , (@('exec', '-m', $model, '-c', "model_reasoning_effort=$effort", '-s', 'read-only', '--ephemeral') +
    @($disableArgs) + @('-C', "`"$repoPath`"", '-o', "`"$resultPath`"", '-'))
}
