# Tests scripts\install.ps1 and scripts\uninstall.ps1 against a fake Firefox setup in a temporary APPDATA.
# Plain asserts (no Pester) so it runs unchanged in Windows PowerShell 5.1 and PowerShell 7.
# Usage: tests\windows\installer.Tests.ps1   (throws on the first failure)

$ErrorActionPreference = 'Stop'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Install = Join-Path $Repo 'scripts\install.ps1'
$Uninstall = Join-Path $Repo 'scripts\uninstall.ps1'
$Shell = (Get-Process -Id $PID).Path  # powershell.exe or pwsh: run the scripts in the same edition as this test
$MarkBegin = '// >>> ultrafox'
$MarkEnd = '// <<< ultrafox'
$OriginalCss = '/* original userChrome marker */'
$UnrelatedPref = 'user_pref("browser.startup.page", 3);'

function Assert([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw "FAIL: $Message" }
  Write-Host "ok - $Message"
}
function Get-Lines([string]$Path) { [IO.File]::ReadAllText($Path) -split "`r?`n" }
function Get-LineCount([string]$Path, [string]$Line) { @(Get-Lines $Path | Where-Object { $_ -eq $Line }).Count }
function Get-Backups([string]$ProfileDir) { @(Get-ChildItem -Path $ProfileDir -Directory -Filter 'chrome.bak-*') }

# Runs a script in a child process, like a user would, and returns its output.
function Invoke-Child([string]$Script, [string[]]$Arguments) {
  $out = & $Shell -NoProfile -ExecutionPolicy Bypass -File $Script @Arguments | Out-String
  Write-Host $out
  if ($LASTEXITCODE -ne 0) { throw "$Script exited with code $LASTEXITCODE" }
  return $out
}

function Assert-Installed([string]$ProfileDir) {
  $css = Join-Path $ProfileDir 'chrome\userChrome.css'
  Assert ((Get-FileHash $css).Hash -eq (Get-FileHash (Join-Path $Repo 'theme\userChrome.css')).Hash) 'chrome\userChrome.css equals theme\userChrome.css'
  Assert (Test-Path (Join-Path $ProfileDir 'chrome\.ultrafox')) 'chrome\.ultrafox marker file exists'
  $userJs = Join-Path $ProfileDir 'user.js'
  Assert ((Get-LineCount $userJs $MarkBegin) -eq 1) 'user.js has exactly one begin marker'
  Assert ((Get-LineCount $userJs $MarkEnd) -eq 1) 'user.js has exactly one end marker'
  Assert ((Get-LineCount $userJs $UnrelatedPref) -eq 1) 'user.js keeps the unrelated pref once'
  $lines = @(Get-Lines $userJs)
  $begin = [array]::IndexOf($lines, $MarkBegin)
  $end = [array]::IndexOf($lines, $MarkEnd)
  $block = @($lines[($begin + 1)..($end - 1)])
  foreach ($pref in (Get-Lines (Join-Path $Repo 'theme\user.js') | Where-Object { $_ -ne '' })) {
    if ($block -notcontains $pref) { throw "FAIL: user.js block is missing: $pref" }
  }
  Write-Host 'ok - user.js block contains every line of theme\user.js'
}

$Temp = Join-Path ([IO.Path]::GetTempPath()) ('ultrafox-test-' + [Guid]::NewGuid().ToString('N'))
$OldAppData = $env:APPDATA
try {
  # 1. Fake Firefox setup: Firefox starts with the default-release profile ([Install...] Default). The first
  # listed profile and a later *default-release* one (left over from a profile reset) are decoys.
  $env:APPDATA = Join-Path $Temp 'AppData\Roaming'
  $FirefoxRoot = Join-Path $env:APPDATA 'Mozilla\Firefox'
  $Main = Join-Path $FirefoxRoot 'Profiles\abcd1234.default-release'
  $Other = Join-Path $FirefoxRoot 'Profiles\wxyz5678.default'
  $Stale = Join-Path $FirefoxRoot 'Profiles\efgh9012.default-release-1'
  New-Item -ItemType Directory -Force -Path (Join-Path $Main 'chrome') | Out-Null
  New-Item -ItemType Directory -Force -Path $Other | Out-Null
  New-Item -ItemType Directory -Force -Path $Stale | Out-Null
  $ini = @(
    '[Install308046B0AF4A39CB]', 'Default=Profiles/abcd1234.default-release', 'Locked=1', '',
    '[Profile1]', 'Name=default', 'IsRelative=1', 'Path=Profiles/wxyz5678.default', 'Default=1', '',
    '[Profile0]', 'Name=default-release', 'IsRelative=1', 'Path=Profiles/abcd1234.default-release', '',
    '[Profile2]', 'Name=default-release-1', 'IsRelative=1', 'Path=Profiles/efgh9012.default-release-1', '',
    '[General]', 'StartWithLastProfile=1', 'Version=2', ''
  ) -join "`r`n"
  [IO.File]::WriteAllText((Join-Path $FirefoxRoot 'profiles.ini'), $ini)
  [IO.File]::WriteAllText((Join-Path $Main 'chrome\userChrome.css'), "$OriginalCss`r`n")
  [IO.File]::WriteAllText((Join-Path $Main 'user.js'), "$UnrelatedPref`r`n")

  Assert (@(Get-Process -Name firefox -ErrorAction SilentlyContinue).Count -eq 0) 'precondition: Firefox is not running'

  # 2-3. Install with the profile given as an argument (non-interactive).
  Write-Host '# install.ps1 <profile>'
  $out = Invoke-Child $Install @($Main)
  Assert-Installed $Main
  $backups = Get-Backups $Main
  Assert ($backups.Count -eq 1) 'existing chrome\ backed up to one chrome.bak-*'
  Assert ((Get-LineCount (Join-Path $backups[0].FullName 'userChrome.css') $OriginalCss) -eq 1) 'backup holds the original userChrome.css'
  Assert ($out -match 'Start Firefox to see UltraFox\.') 'no restart attempted (Firefox not running)'
  Assert (-not (Test-Path (Join-Path $Other 'chrome'))) 'other profile untouched'

  # 4. Install again: idempotent.
  Write-Host '# install.ps1 <profile> (again)'
  Invoke-Child $Install @($Main) | Out-Null
  Assert-Installed $Main
  Assert ((Get-Backups $Main).Count -eq 1) 'second install makes no new backup'

  # 5. Uninstall: original chrome\ back, block gone, unrelated pref kept.
  Write-Host '# uninstall.ps1 <profile>'
  Invoke-Child $Uninstall @($Main) | Out-Null
  Assert ((Get-LineCount (Join-Path $Main 'chrome\userChrome.css') $OriginalCss) -eq 1) 'original chrome\userChrome.css restored'
  Assert (-not (Test-Path (Join-Path $Main 'chrome\.ultrafox'))) 'chrome\.ultrafox gone'
  Assert ((Get-Backups $Main).Count -eq 0) 'no chrome.bak-* left'
  $userJs = Join-Path $Main 'user.js'
  Assert ((Get-LineCount $userJs $MarkBegin) -eq 0 -and (Get-LineCount $userJs $MarkEnd) -eq 0) 'user.js markers removed'
  Assert ((Get-LineCount $userJs $UnrelatedPref) -eq 1) 'user.js keeps the unrelated pref'
  Assert (-not ([IO.File]::ReadAllText($userJs) -match 'toolkit\.legacyUserProfileCustomizations')) 'user.js has no UltraFox prefs left'

  # 6. Profile picker: no argument, Enter at the prompt picks the profile Firefox starts with.
  # Read-Host is stubbed (functions shadow cmdlets), so this does not depend on the runner's stdin.
  Write-Host '# install.ps1 (no argument, default choice)'
  function Read-Host([string]$Prompt) {
    if ($Prompt -like 'Install into which profile*') { return '' }
    throw "Unexpected prompt: $Prompt"
  }
  $out = & $Install 6>&1 | Out-String
  Write-Host $out
  Remove-Item Function:\Read-Host
  Assert ($out -match '\(default\)') 'picker lists the profiles with a default'
  Assert-Installed $Main
  Assert (-not (Test-Path (Join-Path $Other 'chrome')) -and -not (Test-Path (Join-Path $Stale 'chrome'))) 'picker chose the [Install] Default profile, not a decoy'

  # Piped path (irm | iex) is not tested: install.ps1 downloads a hardcoded release URL with no override.
  Write-Host 'All installer tests passed.'
} finally {
  $env:APPDATA = $OldAppData
  Remove-Item -Recurse -Force $Temp -ErrorAction SilentlyContinue
}
