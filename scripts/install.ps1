# UltraFox theme installer for Windows: copies theme/userChrome.css into a Firefox profile and adds
# UltraFox prefs to user.js between markers. Never overwrites: an existing chrome\ is backed up.
# Usage: scripts\install.ps1 [profile-dir]
#    or: irm https://raw.githubusercontent.com/gvart/ultrafox/main/scripts/install.ps1 | iex
# Written for Windows PowerShell 5.1 and PowerShell 7. No `exit`: piped into iex it would close the console.

function Install-UltraFox {
  param([string]$ProfileDir)
  $ErrorActionPreference = 'Stop'
  $ReleaseZip = 'https://github.com/gvart/ultrafox/releases/latest/download/ultrafox-theme.zip'
  $MarkBegin = '// >>> ultrafox'
  $MarkEnd = '// <<< ultrafox'
  $FirefoxRoot = Join-Path $env:APPDATA 'Mozilla\Firefox'

  # Run from a checkout: use its theme\. Piped from irm: fetch the theme from the latest release.
  $Root = $null
  $Temp = $null
  if ($PSCommandPath -and (Test-Path (Join-Path (Split-Path -Parent $PSCommandPath) '..\theme\userChrome.css'))) {
    $Root = (Resolve-Path (Join-Path (Split-Path -Parent $PSCommandPath) '..')).Path
  } else {
    $Temp = Join-Path ([IO.Path]::GetTempPath()) ('ultrafox-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $Temp | Out-Null
    Write-Host 'Downloading the UltraFox theme...'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $ReleaseZip -OutFile (Join-Path $Temp 'theme.zip') -UseBasicParsing
    Expand-Archive -Path (Join-Path $Temp 'theme.zip') -DestinationPath $Temp -Force
    $Root = $Temp
    if (-not (Test-Path (Join-Path $Root 'theme\userChrome.css'))) { throw 'Download did not contain theme\userChrome.css' }
  }

  try {
    if (-not $ProfileDir) { $ProfileDir = Select-UltraFoxProfile $FirefoxRoot }
    if (-not $ProfileDir) { return }
    if (-not (Test-Path -PathType Container $ProfileDir)) { throw "Profile dir not found: $ProfileDir" }
    $ProfileDir = (Resolve-Path $ProfileDir).Path  # [IO.File] below doesn't follow PowerShell's current directory
    Write-Host "Installing UltraFox theme into: $ProfileDir"

    # 1. chrome\ - back up anything that is not already ours
    $Chrome = Join-Path $ProfileDir 'chrome'
    if ((Test-Path $Chrome) -and -not (Test-Path (Join-Path $Chrome '.ultrafox'))) {
      $Backup = 'chrome.bak-' + (Get-Date -Format 'yyyyMMddHHmmss')
      Rename-Item -Path $Chrome -NewName $Backup
      Write-Host "Backed up existing chrome\ to $Backup"
    }
    New-Item -ItemType Directory -Force -Path $Chrome | Out-Null
    Copy-Item (Join-Path $Root 'theme\userChrome.css') (Join-Path $Chrome 'userChrome.css') -Force
    Set-Content -Path (Join-Path $Chrome '.ultrafox') -Value '' -NoNewline

    # 2. user.js - replace our marked block, leave everything else alone
    $UserJs = Join-Path $ProfileDir 'user.js'
    $kept = New-Object System.Collections.Generic.List[string]
    if (Test-Path $UserJs) {
      $skip = $false
      foreach ($line in ([IO.File]::ReadAllText($UserJs) -split "`r?`n")) {
        if ($line -eq $MarkBegin) { $skip = $true; continue }
        if ($line -eq $MarkEnd) { $skip = $false; continue }
        if (-not $skip) { $kept.Add($line) }
      }
      while ($kept.Count -gt 0 -and $kept[$kept.Count - 1] -eq '') { $kept.RemoveAt($kept.Count - 1) }
    }
    $prefs = [IO.File]::ReadAllText((Join-Path $Root 'theme\user.js')).TrimEnd()
    $text = (@($kept) + @($MarkBegin, $prefs, $MarkEnd)) -join "`n"
    [IO.File]::WriteAllText($UserJs, $text + "`n", (New-Object System.Text.UTF8Encoding($false)))

    Write-Host 'Done. Undo any time with:'
    Write-Host "  & ([scriptblock]::Create((irm https://raw.githubusercontent.com/gvart/ultrafox/main/scripts/uninstall.ps1))) `"$ProfileDir`""

    # The theme loads when Firefox starts: offer to restart it.
    $running = @(Get-Process -Name firefox -ErrorAction SilentlyContinue)
    if ($running.Count -gt 0) {
      $answer = Read-Host 'Restart Firefox now to apply it? [Y/n]'
      if ($answer -eq '' -or $answer -match '^[Yy]') {
        $exe = ($running | Where-Object { $_.Path } | Select-Object -First 1).Path
        foreach ($p in $running) { [void]$p.CloseMainWindow() }
        for ($i = 0; $i -lt 50 -and @(Get-Process -Name firefox -ErrorAction SilentlyContinue).Count -gt 0; $i++) { Start-Sleep -Milliseconds 200 }
        if ($exe) { Start-Process $exe } else { Write-Host 'Start Firefox to see UltraFox.' }
      } else {
        Write-Host 'Restart Firefox to see UltraFox.'
      }
    } else {
      Write-Host 'Start Firefox to see UltraFox.'
    }
  } finally {
    if ($Temp) { Remove-Item -Recurse -Force $Temp -ErrorAction SilentlyContinue }
  }
}

# Lists the profiles in profiles.ini and asks which one to use. The default is the one Firefox itself
# starts with (the [Install...] section's Default), else a *default-release* profile, else the first.
function Select-UltraFoxProfile([string]$FirefoxRoot) {
  $ini = Join-Path $FirefoxRoot 'profiles.ini'
  if (-not (Test-Path $ini)) { throw "No profiles.ini at $ini" }
  $profiles = New-Object System.Collections.Generic.List[object]
  $installDefault = $null
  $section = $null
  $current = $null
  foreach ($line in (Get-Content -Path $ini)) {
    $line = $line.Trim()
    if ($line -match '^\[(.+)\]$') {
      $section = $Matches[1]
      $current = $null
      if ($section -like 'Profile*') { $current = @{ Path = $null; IsRelative = '1' }; $profiles.Add($current) }
      continue
    }
    if ($line -match '^([^=]+)=(.*)$') {
      $key = $Matches[1]; $value = $Matches[2]
      if ($current -and ($key -eq 'Path' -or $key -eq 'IsRelative')) { $current[$key] = $value }
      if ($section -like 'Install*' -and $key -eq 'Default' -and -not $installDefault) { $installDefault = $value }
    }
  }
  $paths = @($profiles | Where-Object { $_.Path } | ForEach-Object {
    if ($_.IsRelative -eq '1') { Join-Path $FirefoxRoot ($_.Path -replace '/', '\') } else { $_.Path }
  })
  if ($paths.Count -eq 0) { throw "No profiles found in $ini" }

  $default = 0
  for ($i = 0; $i -lt $paths.Count; $i++) { if ($paths[$i] -like '*default-release*') { $default = $i } }
  if ($installDefault) {
    $want = if ($installDefault -match '^[A-Za-z]:\\') { $installDefault } else { Join-Path $FirefoxRoot ($installDefault -replace '/', '\') }
    for ($i = 0; $i -lt $paths.Count; $i++) { if ($paths[$i] -eq $want) { $default = $i } }
  }

  Write-Host 'Firefox profiles:'
  for ($i = 0; $i -lt $paths.Count; $i++) {
    $mark = if ($i -eq $default) { '  (default)' } else { '' }
    Write-Host ("  {0}) {1}{2}" -f $i, $paths[$i], $mark)
  }
  $choice = Read-Host "Install into which profile? [$default]"
  if ($choice -eq '') { $choice = "$default" }
  if ($choice -notmatch '^\d+$' -or [int]$choice -ge $paths.Count) { throw 'Invalid choice' }
  return $paths[[int]$choice]
}

Install-UltraFox @args
