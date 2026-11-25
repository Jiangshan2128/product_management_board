# Wait for Vite local port then open browser
$ErrorActionPreference = 'SilentlyContinue'
$url = $null
for ($i = 0; $i -lt 60; $i++) {
  foreach ($port in 5300..5315) {
    try {
      $client = New-Object System.Net.Sockets.TcpClient
      $iar = $client.BeginConnect('127.0.0.1', $port, $null, $null)
      $ok = $iar.AsyncWaitHandle.WaitOne(200, $false)
      if ($ok -and $client.Connected) {
        $client.EndConnect($iar)
        $client.Close()
        $url = "http://127.0.0.1:$port/"
        break
      }
      $client.Close()
    } catch {
      try { $client.Close() } catch {}
    }
  }
  if ($url) { break }
  Start-Sleep -Milliseconds 400
}

if (-not $url) {
  $url = 'http://127.0.0.1:5300/'
  Write-Host "Port not detected, opening default $url"
} else {
  Write-Host "Opening $url"
}

Start-Process $url
exit 0
