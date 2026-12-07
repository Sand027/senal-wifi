# Utilidades de red sin depender del idioma de Windows.
#   -Mode config     : adaptador activo, IP, puerta de enlace, DNS, tipo (WiFi/LAN)
#   -Mode ping       : latencia/jitter/pérdida hacia -Targets (separados por coma)
#   -Mode trace      : primeros saltos hacia internet (detecta módem del proveedor / doble NAT)
#   -Mode neighbors  : tabla ARP de la interfaz -IfIndex
param([string]$Mode = 'config', [string]$Targets = '', [int]$Count = 8, [int]$IfIndex = 0, [int]$Hops = 4)
$ErrorActionPreference = 'Stop'

function Out-Json($o) { $o | ConvertTo-Json -Depth 6 -Compress }

switch ($Mode) {
  'config' {
    # API de .NET: responde en milisegundos (Get-NetIPConfiguration puede tardar más de 30 s)
    $primaryIp = $null
    try { $sock = New-Object System.Net.Sockets.Socket([System.Net.Sockets.AddressFamily]::InterNetwork, [System.Net.Sockets.SocketType]::Dgram, [System.Net.Sockets.ProtocolType]::Udp); $sock.Connect('1.1.1.1', 53); $primaryIp = $sock.LocalEndPoint.Address.ToString(); $sock.Close() } catch { }
    $list = @()
    foreach ($ni in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
      if ($ni.OperationalStatus -ne 'Up' -or $ni.NetworkInterfaceType -eq 'Loopback') { continue }
      $props = $ni.GetIPProperties()
      $gw = $props.GatewayAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' -and $_.Address.ToString() -ne '0.0.0.0' } | Select-Object -First 1
      $ua = $props.UnicastAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' } | Select-Object -First 1
      if (-not $gw -or -not $ua) { continue }
      $idx = 0; try { $idx = $props.GetIPv4Properties().Index } catch { }
      $mac = ($ni.GetPhysicalAddress().GetAddressBytes() | ForEach-Object { $_.ToString('x2') }) -join ':'
      $mbps = [math]::Round($ni.Speed / 1e6)
      $list += [ordered]@{
        ifIndex = $idx; alias = $ni.Name; description = $ni.Description
        type = $(if ($ni.NetworkInterfaceType -eq 'Wireless80211') { 'wifi' } else { 'lan' }); mac = $mac
        linkSpeed = $(if ($mbps -ge 1000) { "$([math]::Round($mbps / 1000, 1)) Gbps" } else { "$mbps Mbps" })
        ip = $ua.Address.ToString(); prefix = $ua.PrefixLength; gateway = $gw.Address.ToString()
        dns = @($props.DnsAddresses | Where-Object { $_.AddressFamily -eq 'InterNetwork' } | ForEach-Object { $_.ToString() })
        metric = $(if ($ua.Address.ToString() -eq $primaryIp) { 0 } else { 1 })
      }
    }
    Out-Json @{ adapters = @($list | Sort-Object { $_.metric }) }
  }
  'ping' {
    $p = New-Object System.Net.NetworkInformation.Ping
    $res = @()
    foreach ($t in ($Targets -split ',' | Where-Object { $_ })) {
      $times = @(); $lost = 0
      for ($i = 0; $i -lt $Count; $i++) {
        try { $r = $p.Send($t, 1000); if ($r.Status -eq 'Success') { $times += [int]$r.RoundtripTime } else { $lost++ } } catch { $lost++ }
        Start-Sleep -Milliseconds 120
      }
      $jitter = 0
      if ($times.Count -gt 1) { $d = 0; for ($i = 1; $i -lt $times.Count; $i++) { $d += [math]::Abs($times[$i] - $times[$i - 1]) }; $jitter = [math]::Round($d / ($times.Count - 1), 1) }
      $res += [ordered]@{
        target = $t; sent = $Count; lost = $lost; loss = [math]::Round($lost * 100 / $Count)
        avg = $(if ($times.Count) { [math]::Round(($times | Measure-Object -Average).Average, 1) } else { $null })
        min = $(if ($times.Count) { ($times | Measure-Object -Minimum).Minimum } else { $null })
        max = $(if ($times.Count) { ($times | Measure-Object -Maximum).Maximum } else { $null })
        jitter = $jitter; samples = $times
      }
    }
    Out-Json @{ results = @($res) }
  }
  'trace' {
    $p = New-Object System.Net.NetworkInformation.Ping
    $opt = New-Object System.Net.NetworkInformation.PingOptions
    $buf = [byte[]](1..32)
    $hopList = @()
    for ($ttl = 1; $ttl -le $Hops; $ttl++) {
      $opt.Ttl = $ttl; $addr = $null; $ms = $null
      try { $r = $p.Send('1.1.1.1', 1500, $buf, $opt); if ($r.Address) { $addr = $r.Address.ToString() }; $ms = [int]$r.RoundtripTime; $st = [string]$r.Status } catch { $st = 'Error' }
      $hopList += [ordered]@{ ttl = $ttl; address = $addr; status = $st }
      if ($st -eq 'Success') { break }
    }
    Out-Json @{ hops = @($hopList) }
  }
  'neighbors' {
    $n = Get-NetNeighbor -AddressFamily IPv4 -InterfaceIndex $IfIndex -ErrorAction SilentlyContinue |
      Where-Object { $_.LinkLayerAddress -and $_.LinkLayerAddress -ne '00-00-00-00-00-00' -and $_.LinkLayerAddress -ne 'FF-FF-FF-FF-FF-FF' -and $_.State -ne 'Unreachable' -and $_.State -ne 'Incomplete' -and -not ($_.IPAddress -match '^(22[4-9]|23[0-9]|255).') } |
      ForEach-Object { [ordered]@{ ip = $_.IPAddress; mac = ($_.LinkLayerAddress -replace '-', ':').ToLower(); state = [string]$_.State } }
    Out-Json @{ neighbors = @($n) }
  }
}
