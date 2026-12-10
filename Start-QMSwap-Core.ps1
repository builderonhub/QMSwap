param([switch]$EnablePerpBackend)
$ErrorActionPreference="Stop"
Set-Location -LiteralPath $PSScriptRoot
$env:QMS_PERP_ENABLED="0"
$env:PERP_PORT="5180"
$backend=$null
function Test-Port([int]$port){
  return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}
if(Test-Port 5273){throw "Port 5273 is occupied. Stop the old gateway first (Ctrl+C)."}
try {
  if($EnablePerpBackend){
    $required=@("QMS_RPC_URL","PERP_PUBLIC_RPC_URL","PERP_CLEARING_ADDRESS","PERP_MATCHER_KEY","PERP_USDC_ADDRESS")
    foreach($name in $required){
      if(-not [Environment]::GetEnvironmentVariable($name,"Process")){throw "Missing environment variable: $name"}
    }
    if(Test-Port 5180){throw "Port 5180 is occupied. Stop the old local backend first (Ctrl+C)."}
    $node=(Get-Command node.exe -ErrorAction Stop).Source
    $backend=Start-Process -FilePath $node -ArgumentList "backend/qms.js" -WorkingDirectory (Join-Path $PSScriptRoot "perpdex") -PassThru -NoNewWindow
    $ready=$false
    for($i=0;$i -lt 40;$i++){
      if($backend.HasExited){throw "QMS backend exited. Check terminal output."}
      try{
        $c=Invoke-RestMethod -Uri "http://127.0.0.1:5180/perpdex/api/config" -TimeoutSec 2
        if($c.local -eq $false -and $c.chainId -eq 19480 -and $c.clearing -eq $env:PERP_CLEARING_ADDRESS -and $c.collateral -eq $env:PERP_USDC_ADDRESS){$ready=$true;break}
        throw "Backend network/deployment mismatch."
      }catch{Start-Sleep -Seconds 1}
    }
    if(-not $ready){throw "QMS backend failed readiness check."}
    $env:QMS_PERP_ENABLED="1"
    Write-Host "QMS Testnet Perpetual backend enabled." -ForegroundColor Green
  } else {
    Write-Host "Perpetual trading disabled until QMS backend is configured." -ForegroundColor Yellow
  }
  Write-Host "QMSwap: http://127.0.0.1:5273" -ForegroundColor Cyan
  & npm.cmd run dev
  if($LASTEXITCODE -ne 0){throw "Frontend exited with error."}
} finally {
  if($backend -and -not $backend.HasExited){Stop-Process -Id $backend.Id -ErrorAction SilentlyContinue}
  $env:QMS_PERP_ENABLED="0"
}
