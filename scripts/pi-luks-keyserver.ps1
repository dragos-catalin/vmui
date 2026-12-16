#  Tiny key server for the Pi's encrypted data partition.
#
#  The key for /dev/mmcblk0p1 lives HERE, on the PC, never on the Pi: root on the Pi is a
#  different disk, so someone who walks off with the microSD (or the whole Pi) gets an
#  encrypted blob and nothing to open it with.
#
#  Raw TcpListener, not HttpListener: an HttpListener prefix like http://+:8788/ needs a URL
#  ACL and therefore elevation. This needs neither. It answers only a request that carries
#  the shared token, and it answers only the key - nothing else can be asked of it.
#
#  Key:   .private/pi-data.key     (48 random bytes, base64)
#  Token: .private/pi-luks-token   (shared with the Pi at /etc/luks-keyserver.token)
#
#  pwsh -NoProfile -File scripts/pi-luks-keyserver.ps1            # serve
#  pwsh -NoProfile -File scripts/pi-luks-keyserver.ps1 -Install    # + start at logon
#  pwsh -NoProfile -File scripts/pi-luks-keyserver.ps1 -Probe      # ask it for the key
[CmdletBinding()]
param(
  [int] $Port = 8788,
  [string] $Listen = '0.0.0.0',
  [switch] $Install,
  [switch] $Probe,
  [switch] $Stop
)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
$keyFile = Join-Path $repoRoot '.private\pi-data.key'
$tokenFile = Join-Path $repoRoot '.private\pi-luks-token'
$logDir = Join-Path $repoRoot '.copilot-tmp\pi-luks'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'keyserver.log'

function Write-Log([string]$m) { "$(Get-Date -Format o) $m" | Add-Content $log }

if (-not (Test-Path $keyFile)) { throw "no key at $keyFile" }
if (-not (Test-Path $tokenFile)) {
  $t = -join ((1..48) | ForEach-Object { 'abcdefghijklmnopqrstuvwxyz0123456789'[(Get-Random -Max 36)] })
  [IO.File]::WriteAllText($tokenFile, $t)
  Write-Host "generated $tokenFile"
}
$key = (Get-Content $keyFile -Raw).Trim()
$token = (Get-Content $tokenFile -Raw).Trim()

if ($Probe) {
  $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/key" -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 5 -UseBasicParsing
  $got = $r.Content.Trim()
  if ($got -eq $key) { Write-Host 'PROBE OK - the server returns the right key'; exit 0 }
  Write-Host "PROBE MISMATCH (got $($got.Length) chars, expected $($key.Length))"; exit 1
}

if ($Stop) {
  Get-CimInstance Win32_Process -Filter "Name='pwsh.exe'" |
    Where-Object { $_.CommandLine -like '*pi-luks-keyserver.ps1*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force; "stopped $($_.ProcessId)" }
  exit 0
}

if ($Install) {
  $task = 'pi-luks-keyserver'
  $script = Join-Path $PSScriptRoot 'pi-luks-keyserver.ps1'
  # Launch through hidden-run.vbs: a console exe started directly under an interactive
  # logon token flashes a window even with -WindowStyle Hidden. A missing launcher must
  # fail loudly, not silently fall back to flashing a console.
  $vbs = Join-Path $PSScriptRoot 'hidden-run.vbs'
  if (-not (Test-Path $vbs)) { throw "missing $vbs — the hidden task launcher (a bare console exe flashes a window on every logon)" }
  $action = "wscript.exe `"$vbs`" --wait pwsh -NoProfile -File `"$script`""
  schtasks /Create /TN $task /TR $action /SC ONLOGON /F | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'could not register the logon task' }
  schtasks /Run /TN $task | Out-Null
  Write-Host "registered + started task '$task' (listens on $Listen`:$Port)"
  exit 0
}

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Parse($Listen), $Port)
$listener.Start()
Write-Log "listening on ${Listen}:$Port"
Write-Host "pi-luks keyserver listening on ${Listen}:$Port (log: $log)"

while ($true) {
  try {
    $client = $listener.AcceptTcpClient()
  } catch {
    Write-Log "accept failed: $($_.Exception.Message)"; break
  }
  try {
    $client.ReceiveTimeout = 5000
    $stream = $client.GetStream()
    $reader = [System.IO.StreamReader]::new($stream)
    $requestLine = $reader.ReadLine()
    $auth = ''
    while ($true) {
      $line = $reader.ReadLine()
      if ([string]::IsNullOrEmpty($line)) { break }
      if ($line -match '^(?i)authorization:\s*Bearer\s*(.+)$') { $auth = $matches[1].Trim() }
    }
    $remote = $client.Client.RemoteEndPoint.Address.ToString()
    # Only the key, only with the token. Everything else gets a 404 with no detail.
    if ($requestLine -match '^GET\s+/key\s' -and $auth -eq $token) {
      $body = "$key`n"
      $code = '200 OK'
      Write-Log "key served to $remote"
    } else {
      $body = "not here`n"
      $code = '404 Not Found'
      Write-Log "refused $remote ($requestLine, token $($auth.Length) chars)"
    }
    $bytes = [Text.Encoding]::ASCII.GetBytes($body)
    $header = "HTTP/1.1 $code`r`nContent-Type: text/plain`r`nContent-Length: $($bytes.Length)`r`nConnection: close`r`n`r`n"
    $hb = [Text.Encoding]::ASCII.GetBytes($header)
    $stream.Write($hb, 0, $hb.Length)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush()
  } catch {
    Write-Log "request failed: $($_.Exception.Message)"
  } finally {
    $client.Close()
  }
}
