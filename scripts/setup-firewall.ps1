<#
.SYNOPSIS
  Configure Windows Firewall inbound rules for Partab (پرتاب) and check LAN link speed.
#>
$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator
)

if (-not $isAdmin) {
  Write-Host 'Requesting Administrator privileges to add Windows Firewall rules...' -ForegroundColor Yellow
  Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  exit 0
}

$rules = @(
  @{ Name = 'Partab Discovery (UDP 41234)'; Protocol = 'UDP'; Port = 41234 },
  @{ Name = 'Partab Transfer (TCP 41235)'; Protocol = 'TCP'; Port = 41235 }
)

foreach ($rule in $rules) {
  $existing = Get-NetFirewallRule -DisplayName $rule.Name -ErrorAction SilentlyContinue
  if ($existing) {
    Remove-NetFirewallRule -DisplayName $rule.Name
  }
  New-NetFirewallRule `
    -DisplayName $rule.Name `
    -Direction Inbound `
    -Action Allow `
    -Protocol $rule.Protocol `
    -LocalPort $rule.Port `
    -Profile Any | Out-Null
  Write-Host "[OK] Firewall rule added: $($rule.Name)" -ForegroundColor Green
}

Write-Host ''
Write-Host 'Active Network Adapters:' -ForegroundColor Cyan
Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
  Write-Host (" - {0}: {1} ({2})" -f $_.Name, $_.LinkSpeed, $_.InterfaceDescription)
  if ($_.LinkSpeed -match '^(\d+)\s*Mbps' -and [int]$Matches[1] -lt 1000) {
    Write-Host "   [!] Link speed is below 1 Gbps. Check patch panel/cable pairs or MikroTik/switch port." -ForegroundColor Yellow
  }
}

Write-Host ''
Write-Host 'Press Enter to close...'
[void][System.Console]::ReadLine()
