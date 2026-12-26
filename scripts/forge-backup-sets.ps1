#  Shared definitions for the forge backup scripts. Dot-sourced by forge-weekly-stick.ps1,
#  forge-restic.ps1 and forge-mirror-task.ps1; covered by forge-backup-sets.test.ps1.
#
#  - The OPERATOR ENVIRONMENT: what this PC needs besides the repositories to run the projects
#    again, none of which is in git or on the forge. That is the SSH keys, the release/updater
#    signing keys of every app, ~/.codai, ~/.copilot, this repo's .private and the scheduled
#    task definitions.
#  - The small, irreplaceable half of the codai DR kit (H:\dr-kit), for the stick.
#  - The stick freshness rule the nightly heartbeat alerts on.

# Top-level entries of ~/.codai and ~/.copilot that are left out: logs, scratch, caches and stale
# bulk. A pattern with a backslash names a child of a top-level entry (`backup\work` is the 1.4 GB
# selection output of the October workspace backup, superseded by this one).
$script:OperatorEnvSkip = @{
  '.codai'   = @('logs', 'tmp', 'stop-state', 'band-watch.tmp', 'fl242-lane', 'fl242-import-*', 'backup\work')
  '.copilot' = @('logs', 'repos')
}

# Signing material of the other apps, each in its own folder under the home directory
# (owner's decision, 2026-12-26).
$script:SigningKeyDirs = @('.tauri', '.4eve-signing', '.brivio\android', '.brivio-secrets', '.dashy', '.lietome',
  '.scrin', '.swami', '.gnupg')

# Any other key-like file in a home dot-folder is picked up as well, so the key of a NEW app is
# backed up without anyone editing the list above. Folders that only hold caches are not searched.
$script:KeyFileExtensions = @('.jks', '.keystore', '.p12', '.pfx', '.p8', '.key', '.pem', '.mobileprovision')
$script:KeySearchSkipTop = @('.codai', '.copilot', '.ssh', '.gradle', '.cache', '.npm', '.nuget', '.cargo', '.rustup',
  '.m2', '.pnpm-store', '.vscode', '.vscode-insiders', '.cursor', '.local', '.dotnet', '.vs', '.ollama', '.lmstudio', '.conda')
$script:KeySearchPrune = @('node_modules', 'site-packages', '.venv', 'venv', '__pycache__', 'cache', 'caches', '.cache',
  'avd', 'build', 'dist', '.git', 'logs', 'tmp', 'temp', 'certifi', 'cliextensions')

# Open SQLite/app lock files cannot be read while their program runs and carry no data.
$script:OperatorEnvExcludes = @('*.lock', '*.open-lock', '*.startup-lock')

function Resolve-ResticExe {
  $path = (Get-Command restic -ErrorAction Stop).Source
  # WinGet puts restic behind a symlink in ...\WinGet\Links. A restricted process (an agent
  # session) cannot start a program through that reparse point; the target always runs.
  $item = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
  if ($item -and $item.LinkType -and $item.Target) {
    $target = @($item.Target)[0]
    if (-not [IO.Path]::IsPathRooted($target)) { $target = Join-Path (Split-Path $path) $target }
    if (Test-Path -LiteralPath $target) { return $target }
  }
  return $path
}

function Test-NameLike([string]$Name, [string[]]$Patterns) {
  foreach ($p in $Patterns) { if ($Name -like $p) { return $true } }
  return $false
}

function Find-HomeKeyFiles {
  [CmdletBinding()]
  param([string] $HomeDir = $env:USERPROFILE, [int] $Depth = 3)
  $opt = [IO.EnumerationOptions]::new()
  $opt.IgnoreInaccessible = $true
  $opt.AttributesToSkip = [IO.FileAttributes]::ReparsePoint
  # Folders taken whole (no backslash in the name) need no search; `.brivio\android` does not
  # exempt the rest of `.brivio`.
  $skipTop = $script:KeySearchSkipTop + @($script:SigningKeyDirs | Where-Object { $_ -notmatch '\\' })
  $queue = [System.Collections.Generic.Queue[object]]::new()
  foreach ($d in [IO.Directory]::EnumerateDirectories($HomeDir, '*', $opt)) {
    $name = [IO.Path]::GetFileName($d)
    if ($name.StartsWith('.') -and $skipTop -notcontains $name) { $queue.Enqueue(@($d, 0)) }
  }
  $found = [System.Collections.Generic.List[string]]::new()
  while ($queue.Count) {
    $dir, $level = $queue.Dequeue()
    foreach ($f in [IO.Directory]::EnumerateFiles($dir, '*', $opt)) {
      if ($script:KeyFileExtensions -contains [IO.Path]::GetExtension($f).ToLowerInvariant()) { $found.Add($f) }
    }
    if ($level -ge $Depth) { continue }
    foreach ($c in [IO.Directory]::EnumerateDirectories($dir, '*', $opt)) {
      if ($script:KeySearchPrune -notcontains [IO.Path]::GetFileName($c).ToLowerInvariant()) { $queue.Enqueue(@($c, ($level + 1))) }
    }
  }
  return $found.ToArray()
}

function Get-OperatorEnvPaths {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory)][string] $RepoRoot,
    [string] $HomeDir = $env:USERPROFILE
  )
  $out = [System.Collections.Generic.List[string]]::new()
  foreach ($p in @((Join-Path $HomeDir '.ssh'), (Join-Path $RepoRoot '.private'))) {
    if (Test-Path -LiteralPath $p) { $out.Add($p) }
  }
  foreach ($top in $script:OperatorEnvSkip.Keys) {
    $dir = Join-Path $HomeDir $top
    if (-not (Test-Path -LiteralPath $dir)) { continue }
    $skip = @($script:OperatorEnvSkip[$top])
    $flat = @($skip | Where-Object { $_ -notmatch '\\' })
    foreach ($e in Get-ChildItem -LiteralPath $dir -Force) {
      if (Test-NameLike $e.Name $flat) { continue }
      $nested = @($skip | Where-Object { $_ -like "$($e.Name)\*" } | ForEach-Object { $_.Substring($e.Name.Length + 1) })
      if ($nested.Count -and $e.PSIsContainer) {
        foreach ($c in Get-ChildItem -LiteralPath $e.FullName -Force) {
          if (-not (Test-NameLike $c.Name $nested)) { $out.Add($c.FullName) }
        }
      } else { $out.Add($e.FullName) }
    }
  }
  foreach ($rel in $script:SigningKeyDirs) {
    $p = Join-Path $HomeDir $rel
    if (Test-Path -LiteralPath $p) { $out.Add($p) }
  }
  foreach ($f in Find-HomeKeyFiles -HomeDir $HomeDir) {
    $covered = $false
    foreach ($p in $out) {
      if ($f -eq $p -or $f.StartsWith($p + '\', [StringComparison]::OrdinalIgnoreCase)) { $covered = $true; break }
    }
    if (-not $covered) { $out.Add($f) }
  }
  return $out.ToArray()
}

function Get-DrKitSmallPaths {
  [CmdletBinding()]
  param([string] $Kit = 'H:\dr-kit')
  if (-not (Test-Path -LiteralPath $Kit)) { return @() }
  # db\ (the SQL dump) and media\ (user content) are tens of GB and stay on H:. The rest is tens
  # of MB and is what a rebuild cannot do without: code bundle, tf state, cloud specs, the
  # age-encrypted secrets, model pins, the restore plan. The age KEY (H:\dr-keys) is deliberately
  # not part of it.
  @('code', 'state', 'specs', 'secrets', 'models', 'inventory', 'restore-notes', 'RESTORE-PLAN.md', 'MANIFEST.json') |
    ForEach-Object { Join-Path $Kit $_ } | Where-Object { Test-Path -LiteralPath $_ }
}

function Export-TaskDefinitions {
  [CmdletBinding()]
  param([string] $Dir = (Join-Path $env:USERPROFILE ('.codai\backups\scheduled-tasks\' + (Get-Date -Format 'yyyyMMdd'))))
  # Under ~/.codai, so the operator-environment snapshot carries them. Restore one with
  # Register-ScheduledTask -TaskName <name> -Xml (Get-Content -Raw <file>.xml)
  New-Item -ItemType Directory -Force $Dir | Out-Null
  $n = 0
  foreach ($t in @(Get-ScheduledTask -TaskPath '\' -ErrorAction SilentlyContinue)) {
    $safe = $t.TaskName -replace '[\\/:*?"<>|]', '_'
    try {
      Export-ScheduledTask -TaskName $t.TaskName -TaskPath '\' -ErrorAction Stop |
        Set-Content -Encoding unicode -LiteralPath (Join-Path $Dir "$safe.xml")
      $n++
    } catch { Write-Verbose "task $($t.TaskName) not exported: $($_.Exception.Message)" }
  }
  return $n
}

function Write-PathList([string[]]$Paths, [string]$File) {
  # restic --files-from-verbatim: one path per line, UTF-8 without BOM
  [IO.File]::WriteAllLines($File, $Paths, [Text.UTF8Encoding]::new($false))
}

# --- the stick freshness rule -----------------------------------------------------------

function ConvertTo-Dto($Value) {
  if ($null -eq $Value -or "$Value" -eq '') { return $null }
  if ($Value -is [DateTimeOffset]) { return $Value }
  if ($Value -is [datetime]) { return [DateTimeOffset]$Value }
  try { return [DateTimeOffset]::Parse("$Value", [Globalization.CultureInfo]::InvariantCulture) } catch { return $null }
}

function ConvertTo-IsoTime($Value) {
  $d = ConvertTo-Dto $Value
  if ($d) { return $d.ToString('o') }
  return $null
}

function Read-JsonFile([string]$Path) {
  if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return $null }
  try { return Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json } catch { return $null }
}

function Write-StickState {
  param([Parameter(Mandatory)][string] $Path, [Parameter(Mandatory)][hashtable] $State)
  $merged = [ordered]@{}
  $prev = Read-JsonFile $Path
  if ($prev) { foreach ($p in $prev.PSObject.Properties) { $merged[$p.Name] = $p.Value } }
  foreach ($k in $State.Keys) { $merged[$k] = $State[$k] }
  New-Item -ItemType Directory -Force (Split-Path $Path) | Out-Null
  $merged | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 -LiteralPath $Path
}

function Get-StickAlert {
  # The reason to alert, or $null when the stick copy is healthy. The stick is offsite by
  # separation, so being unplugged is its NORMAL state: only a stale (or never seen) snapshot,
  # or a read-back check that found corruption, is worth a message.
  param($LastSnapshot, [bool] $Present, $CheckOk = $null, [int] $MaxAgeDays = 9, [DateTimeOffset] $Now = [DateTimeOffset]::Now)
  if ($CheckOk -eq $false) { return 'ultima verificare a stick-ului a gasit date corupte - inlocuieste stick-ul' }
  $last = ConvertTo-Dto $LastSnapshot
  if (-not $last) {
    if ($Present) { return 'stick-ul nu are niciun snapshot' }
    return 'nu se stie de niciun backup pe stick (stick-ul nu este conectat)'
  }
  $age = [int][math]::Floor(($Now - $last).TotalDays)
  if ($age -gt $MaxAgeDays) {
    $suffix = if ($Present) { '' } else { ' (stick-ul nu este conectat)' }
    return "ultimul snapshot pe stick are $age zile$suffix"
  }
  return $null
}

function Get-StickCandidateDrives {
  # Removable and fixed volumes only: probing a dead network drive can hang for minutes.
  [IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -in 'Removable', 'Fixed' } |
    Where-Object { $_.IsReady } | ForEach-Object { $_.Name.TrimEnd('\') }
}

function Get-StickStatus {
  # What the heartbeat reports about the stick. Plugged in: probe it live and record the result.
  # Unplugged: use what the last run recorded (stick-state.json, written by forge-weekly-stick.ps1
  # and by this function); before that file existed, the previous heartbeat's last-run.json.
  param(
    [Parameter(Mandatory)][string] $StateFile,
    [string] $LastRunFile,
    [Parameter(Mandatory)][scriptblock] $Probe,   # { param($repo) -> @{ snapshots; lastSnapshot } }
    [string[]] $Drives = @(Get-StickCandidateDrives),
    [DateTimeOffset] $Now = [DateTimeOffset]::Now
  )
  $stick = [ordered]@{ present = $false; snapshots = 0; lastSnapshot = $null; drive = $null; lastSeen = $null; checkOk = $null; alert = $null }
  $state = Read-JsonFile $StateFile
  $drive = @($Drives | Where-Object { Test-Path -LiteralPath (Join-Path $_ '.forge-stick') }) | Select-Object -First 1
  if ($drive) {
    $copy = & $Probe (Join-Path $drive 'restic-gh')
    $stick.present = $true
    $stick.drive = $drive
    $stick.snapshots = [int]$copy.snapshots
    $stick.lastSnapshot = ConvertTo-IsoTime $copy.lastSnapshot
    $stick.lastSeen = $Now.ToString('o')
    if ($state) { $stick.checkOk = $state.checkOk }
    if ($stick.snapshots -gt 0) {
      Write-StickState -Path $StateFile -State @{ lastSnapshot = $stick.lastSnapshot; snapshots = $stick.snapshots; drive = $drive; seenAt = $stick.lastSeen }
    }
  } elseif ($state) {
    $stick.snapshots = [int]$state.snapshots
    $stick.lastSnapshot = ConvertTo-IsoTime $state.lastSnapshot
    $stick.drive = $state.drive
    $stick.lastSeen = ConvertTo-IsoTime $state.seenAt
    $stick.checkOk = $state.checkOk
  } else {
    $prev = Read-JsonFile $LastRunFile
    if ($prev -and $prev.stick -and $prev.stick.lastSnapshot) {
      $stick.snapshots = [int]$prev.stick.snapshots
      $stick.lastSnapshot = ConvertTo-IsoTime $prev.stick.lastSnapshot
      $stick.drive = $prev.stick.drive
    }
  }
  $stick.alert = Get-StickAlert -LastSnapshot $stick.lastSnapshot -Present $stick.present -CheckOk $stick.checkOk -Now $Now
  return $stick
}
