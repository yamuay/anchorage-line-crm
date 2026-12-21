<#
.SYNOPSIS
  Offline tests for the trusted launchers' helper logic (scripts/launcher-common.ps1 and
  scripts/list-codex-mcp-servers.py). Never starts Codex or Grok. Run:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test-launchers.ps1
  Exit code 0 = all PASS, 1 = a FAIL. Also run by CI (.github/workflows/ci.yml).
#>
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'launcher-common.ps1')
$repo = Get-RepoRoot $PSScriptRoot
$script:fails = 0
function Check([string]$name, $got, $want) {
  $ok = ("$got" -ceq "$want")
  Write-Output ("{0} {1} (got: {2}; want: {3})" -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $name, $got, $want)
  if (-not $ok) { $script:fails++ }
}
function Throws([scriptblock]$b) { try { & $b | Out-Null; return 'no' } catch { return 'yes' } }
$project = @('Roblox_Studio', 'blender', 'clusterControl')

# --- MCP name comparison is case-sensitive (TOML keys are case-sensitive)
Check 'exact project names are kept' ((Get-CodexMcpDisableArgs @('Roblox_Studio', 'blender', 'clusterControl') $project) -join ' ') ''
Check 'roblox_studio (lowercase) is disabled' ((Get-CodexMcpDisableArgs @('roblox_studio') $project) -join ' ') '-c mcp_servers.roblox_studio.enabled=false'
Check 'BLENDER (uppercase) is disabled' ((Get-CodexMcpDisableArgs @('BLENDER') $project) -join ' ') '-c mcp_servers.BLENDER.enabled=false'
Check 'ClusterControl (case differs) is disabled' ((Get-CodexMcpDisableArgs @('ClusterControl') $project) -join ' ') '-c mcp_servers.ClusterControl.enabled=false'
Check 'other servers are disabled' ((Get-CodexMcpDisableArgs @('playwright', 'node_repl') $project) -join ' ') '-c mcp_servers.playwright.enabled=false -c mcp_servers.node_repl.enabled=false'
Check 'no servers -> no args' ((Get-CodexMcpDisableArgs @() $project).Count) '0'
Check 'unusual name stops the launch' (Throws { Get-CodexMcpDisableArgs @('x y') $project }) 'yes'
Check 'name with a dot stops the launch' (Throws { Get-CodexMcpDisableArgs @('a.b') $project }) 'yes'

# --- model and reasoning effort are fixed (gpt-6.2-sol, medium; owner 2026-11-22/23)
$a = Get-CodexExecArgs @('-c', 'mcp_servers.playwright.enabled=false') 'C:\repo' 'C:\out\result.md'
$joined = $a -join ' '
Check 'exec args use model gpt-6.2-sol' ($joined -cmatch '(^| )-m gpt-6\.2-sol( |$)') 'True'
Check 'exec args set reasoning effort medium' ($joined -cmatch '(^| )-c model_reasoning_effort=medium( |$)') 'True'
Check 'exec args keep -s read-only and --ephemeral' (($joined -cmatch '-s read-only') -and ($joined -cmatch '--ephemeral')) 'True'
Check 'exec args keep the user-MCP disable switch' ($joined -cmatch 'mcp_servers\.playwright\.enabled=false') 'True'
Check 'exec args end with stdin prompt "-"' ($a[-1]) '-'
Check 'exactly one reasoning-effort override' (@($a | Where-Object { $_ -like 'model_reasoning_effort=*' }).Count) '1'
Check 'constant model is gpt-6.2-sol' $CodexReviewModel 'gpt-6.2-sol'
Check 'constant effort is medium' $CodexReviewEffort 'medium'
Check 'another model is refused' (Throws { Get-CodexExecArgs @() 'C:\r' 'C:\o' 'gpt-6-astra' 'medium' }) 'yes'
Check 'a luna model is refused' (Throws { Get-CodexExecArgs @() 'C:\r' 'C:\o' 'gpt-6-luna' 'medium' }) 'yes'
Check 'effort high is refused' (Throws { Get-CodexExecArgs @() 'C:\r' 'C:\o' 'gpt-6.2-sol' 'high' }) 'yes'
Check 'effort low is refused' (Throws { Get-CodexExecArgs @() 'C:\r' 'C:\o' 'gpt-6.2-sol' 'low' }) 'yes'
Check 'effort MEDIUM (case differs) is refused' (Throws { Get-CodexExecArgs @() 'C:\r' 'C:\o' 'gpt-6.2-sol' 'MEDIUM' }) 'yes'
$launcherSrc = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'run-codex-review.ps1')
Check 'launcher has no -Model parameter' ($launcherSrc -cmatch '\[string\]\$Model') 'False'
# Read the live ValidateRange on -Attempt from the AST, so a stale comment cannot satisfy the check (Codex OPS-001-A4 #2)
$capTok = $null; $capErr = $null
$capAst = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'run-codex-review.ps1'), [ref]$capTok, [ref]$capErr)
$attemptParam = @($capAst.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -eq 'Attempt' })
Check 'launcher has exactly one -Attempt parameter' $attemptParam.Count '1'
$range = @($attemptParam | ForEach-Object { $_.Attributes } | Where-Object { $_.TypeName.Name -eq 'ValidateRange' })
Check 'launcher -Attempt has exactly one ValidateRange' $range.Count '1'
Check 'attempt cap lower bound is 1' ($range | ForEach-Object { $_.PositionalArguments[0].Value }) '1'
Check 'attempt cap upper bound is 10 (owner 2026-12-21)' ($range | ForEach-Object { $_.PositionalArguments[1].Value }) '10'
Check 'launcher builds args only via Get-CodexExecArgs' ($launcherSrc -cmatch 'Get-CodexExecArgs \$disable \$repo \$result') 'True'

# --- every launcher script parses (a stray comma once broke run-codex-review.ps1) and is ASCII-only
# (Windows PowerShell 5.1 reads BOM-less UTF-8 as the ANSI code page)
foreach ($s in @('run-codex-review.ps1', 'run-grok-critique.ps1', 'launcher-common.ps1', 'test-launchers.ps1')) {
  $f = Join-Path $PSScriptRoot $s
  $tok = $null; $errs = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$tok, [ref]$errs)
  Check "$s parses without errors" (@($errs).Count) '0'
  Check "$s is ASCII-only" (@([IO.File]::ReadAllBytes($f) | Where-Object { $_ -gt 127 }).Count) '0'
}

# --- TOML reading through the real parser
$tmp = Join-Path $env:TEMP ('anchorage-line-crm-launcher-test-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($tmp)
function Names([string]$toml) {
  $f = Join-Path $tmp ([guid]::NewGuid().ToString('N') + '.toml')
  [IO.File]::WriteAllText($f, $toml, (New-Object Text.UTF8Encoding($false)))
  return ((Read-CodexMcpServerNames $f $PSScriptRoot) -join ',')
}
Check 'quoted root key + inline table' (Names "`"mcp_servers`" = { extra = { command = `"node`" } }`n") 'extra'
Check 'header with trailing comment' (Names "[mcp_servers.extra] # local`ncommand = `"x`"`n") 'extra'
Check 'sub-table only defines the server' (Names "[mcp_servers.x.env]`nA = `"1`"`n") 'x'
Check 'case variants are separate servers' (Names "[mcp_servers.roblox_studio]`ncommand=`"a`"`n[mcp_servers.Roblox_Studio]`ncommand=`"b`"`n") 'Roblox_Studio,roblox_studio'
Check 'single server unrolls to one name' (Names "[mcp_servers.only]`ncommand=`"a`"`n") 'only'
Check 'no MCP servers' (Names "model = `"x`"`n") ''
Check 'invalid TOML stops the launch' (Throws { Names "[mcp_servers.x`n" }) 'yes'
Check 'wrong mcp_servers shape stops the launch' (Throws { Names "mcp_servers = 3`n" }) 'yes'
Check 'case variant end-to-end is disabled' ((Get-CodexMcpDisableArgs @((Names "[mcp_servers.roblox_studio]`ncommand=`"a`"`n") -split ',') $project) -join ' ') '-c mcp_servers.roblox_studio.enabled=false'

# --- several configs are flattened into one list (OPS-001-A2 regression: two servers became 'a b')
function WriteToml([string]$toml) {
  $f = Join-Path $tmp ([guid]::NewGuid().ToString('N') + '.toml')
  [IO.File]::WriteAllText($f, $toml, (New-Object Text.UTF8Encoding($false)))
  return $f
}
$u = WriteToml "[mcp_servers.node_repl]`ncommand=`"a`"`n[mcp_servers.playwright]`ncommand=`"b`"`n"
$p = WriteToml "# comments only`n"
$p2 = WriteToml "[mcp_servers.extra]`ncommand=`"c`"`n"
$flat = Get-CodexMcpServerNamesFromConfigs @($u, $p, (Join-Path $tmp 'missing.toml')) $PSScriptRoot
Check 'two user servers stay two names' (($flat | ForEach-Object { $_ }) -join ',') 'node_repl,playwright'
Check 'flattened list has 2 entries' $flat.Count '2'
Check 'user + project servers are all disabled' ((Get-CodexMcpDisableArgs (Get-CodexMcpServerNamesFromConfigs @($u, $p2) $PSScriptRoot) @()) -join ' ') '-c mcp_servers.node_repl.enabled=false -c mcp_servers.playwright.enabled=false -c mcp_servers.extra.enabled=false'
Check 'comment-only and missing configs give no names' ((Get-CodexMcpServerNamesFromConfigs @($p, (Join-Path $tmp 'missing.toml')) $PSScriptRoot).Count) '0'

# --- reservations and paths
$r = Join-Path $tmp 'X-A1.reserved'
New-ExclusiveFile $r ([byte[]](65))
Check 'a reservation cannot be made twice' (Throws { New-ExclusiveFile $r ([byte[]](66)) }) 'yes'
Check 'repo path is inside the repo' (Test-Inside (Join-Path $repo 'docs') $repo) 'True'
Check 'temp path is outside the repo' (Test-Inside $tmp $repo) 'False'
Check 'Assert-Outside refuses a repo path' (Throws { Assert-Outside (Join-Path $repo 'x.txt') $repo 'P' }) 'yes'

Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
Write-Output ''
if ($script:fails) { Write-Output "FAILED: $($script:fails)"; exit 1 } else { Write-Output 'ALL PASS'; exit 0 }
