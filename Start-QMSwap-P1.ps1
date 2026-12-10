$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'QMSwap\QMS19480'
foreach($port in @(5273,5180)){if(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue){throw "QMSwap port $port busy. Stop QMSwap only."}}
$lock=$null;$backend=$null;$vite=$null;$budgetLock=$null
function Read-Key([string]$Name){$s=ConvertTo-SecureString -String ([IO.File]::ReadAllText((Join-Path $state $Name)).Trim());$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s);try{$k=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim();if($k -notmatch '^0x[0-9a-fA-F]{64}$'){throw 'Invalid service key'};return $k}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}}
try{
$lock=[IO.File]::Open((Join-Path $state 'net-p1.lock'),'OpenOrCreate','ReadWrite','None')
$cfg=Get-Content (Join-Path $state 'net-p2-config.json') -Raw | ConvertFrom-Json
$budgetLock=Join-Path $state ('net-p2-gas-'+$cfg.clearing.ToLowerInvariant()+'.json.lock')
if(Test-Path $budgetLock){throw 'Keeper lock remains from previous shutdown. Check no net-testnet-runtime process before removing only the .lock file. Never remove gas journal.'}
$env:QMS_EXCHANGE_STATE=$state;$env:QMS_PERP_ENABLED='1';$env:PERP_PORT='5180'
try{$env:QMS_QUOTE_KEY=Read-Key 'matcher.dpapi';$env:QMS_QLP_KEY=Read-Key 'qlp-v122-a.dpapi';$env:QMS_KEEPER_KEY=Read-Key 'publisher.dpapi';$backend=Start-Process node.exe -ArgumentList 'perpdex/backend/net-testnet-runtime.mjs' -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru}finally{Remove-Item Env:QMS_QUOTE_KEY,Env:QMS_QLP_KEY,Env:QMS_KEEPER_KEY -ErrorAction SilentlyContinue}
$ok=$false
for($i=0;$i -lt 60;$i++){if($backend.HasExited){throw 'P1 backend exited.'};try{$r=Invoke-RestMethod 'http://127.0.0.1:5180/perpdex/api/config' -TimeoutSec 2;if(($r.chainId -eq 19480) -and ($r.version -eq 'net-p0') -and ($r.clearing -eq $cfg.clearing)){$ok=$true;break}}catch{};Start-Sleep -Seconds 1}
if(-not $ok){throw 'P1 backend unavailable.'}
$vite=Start-Process node.exe -ArgumentList @('node_modules/vite/bin/vite.js','frontend','--host','127.0.0.1','--port','5273','--strictPort') -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru
$ok=$false
for($i=0;$i -lt 45;$i++){if($vite.HasExited){throw 'Vite exited.'};try{$r=Invoke-RestMethod 'http://127.0.0.1:5273/perpdex/api/config' -TimeoutSec 2;if(($r.chainId -eq 19480) -and ($r.clearing -eq $cfg.clearing)){$ok=$true;break}}catch{};Start-Sleep -Seconds 1}
if(-not $ok){throw 'Vite proxy unavailable.'}
$page=Invoke-WebRequest 'http://127.0.0.1:5273/' -UseBasicParsing -TimeoutSec 10
if($page.StatusCode -ne 200 -or $page.Content -notmatch 'qms-core/perpetual.js'){throw 'Main trade page missing.'}
Write-Host 'QMSwap FUNDING + TP/SL TESTNET READY: http://localhost:5273' -ForegroundColor Green
Start-Process 'http://localhost:5273'
while((-not $backend.HasExited) -and (-not $vite.HasExited)){Start-Sleep -Seconds 2}
throw 'A QMSwap service exited.'
}finally{
foreach($p in @($vite,$backend)){if($p -and (-not $p.HasExited)){Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue;try{$p.WaitForExit(5000)|Out-Null}catch{}}}
if($backend -and $backend.HasExited -and $budgetLock -and (Test-Path $budgetLock)){Remove-Item -LiteralPath $budgetLock -Force -ErrorAction SilentlyContinue}
if($lock){$lock.Dispose()};Remove-Item Env:QMS_EXCHANGE_STATE,Env:QMS_PERP_ENABLED,Env:PERP_PORT -ErrorAction SilentlyContinue
}
