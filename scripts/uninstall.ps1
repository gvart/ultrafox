# UltraFox theme uninstaller for Windows: removes our chrome\ and user.js block, restores the latest backup.
# Note: prefs set by user.js stay in prefs.js until changed; see README for resetting them.
# Usage: scripts\uninstall.ps1 <profile-dir>
#    or: & ([scriptblock]::Create((irm https://raw.githubusercontent.com/gvart/ultrafox/main/scripts/uninstall.ps1))) "<profile-dir>"

function Uninstall-UltraFox {
  param([string]$ProfileDir)
  $ErrorActionPreference = 'Stop'
  if (-not $ProfileDir) { throw 'Usage: uninstall.ps1 <profile-dir>' }
  if (-not (Test-Path -PathType Container $ProfileDir)) { throw "Profile dir not found: $ProfileDir" }
  $ProfileDir = (Resolve-Path $ProfileDir).Path  # [IO.File] below doesn't follow PowerShell's current directory

  if (@(Get-Process -Name firefox -ErrorAction SilentlyContinue).Count -gt 0) {
    Write-Host 'Note: Firefox is running. Changes take effect after you restart it.'
  }

  $Chrome = Join-Path $ProfileDir 'chrome'
  if (Test-Path (Join-Path $Chrome '.ultrafox')) {
    Remove-Item -Recurse -Force $Chrome
    Write-Host 'Removed UltraFox chrome\'
  }
  $latest = Get-ChildItem -Path $ProfileDir -Directory -Filter 'chrome.bak-*' -ErrorAction SilentlyContinue |
    Sort-Object Name | Select-Object -Last 1
  if ($latest -and -not (Test-Path $Chrome)) {
    Rename-Item -Path $latest.FullName -NewName 'chrome'
    Write-Host "Restored $($latest.Name) to chrome\"
  }

  $UserJs = Join-Path $ProfileDir 'user.js'
  if (Test-Path $UserJs) {
    $kept = New-Object System.Collections.Generic.List[string]
    $skip = $false
    foreach ($line in ([IO.File]::ReadAllText($UserJs) -split "`r?`n")) {
      if ($line -eq '// >>> ultrafox') { $skip = $true; continue }
      if ($line -eq '// <<< ultrafox') { $skip = $false; continue }
      if (-not $skip) { $kept.Add($line) }
    }
    $text = (@($kept) -join "`n").Trim()
    if ($text) { [IO.File]::WriteAllText($UserJs, $text + "`n", (New-Object System.Text.UTF8Encoding($false))) }
    else { Remove-Item -Force $UserJs }
    Write-Host 'Removed UltraFox prefs block from user.js'
  }
  Write-Host 'Prefs it set stay in prefs.js (e.g. widget.macos.native-context-menus, browser.tabs.closeWindowWithLastTab, widget.macos.titlebar-blend-mode.behind-window, widget.windows.mica): reset them in about:config if you like.'
  Write-Host 'Done.'
}

Uninstall-UltraFox @args
