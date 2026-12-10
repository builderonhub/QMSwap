$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$state = Join-Path $env:LOCALAPPDATA 'QMSwap\QMS19480'
if (-not (Test-Path (Join-Path $state 'exchange-v123-config.json'))) { throw 'V12.3 not deployed. Run installer first.' }
foreach ($port in @(5273,5180)) { if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw "QMSwap port $port is busy. Stop only QMSwap." } }
$lock=$null; $backend=$null; $vite=$null; $keeper=$null
try {
    $lock=[IO.File]::Open((Join-Path $state 'exchange-v123.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    $secure=ConvertTo-SecureString -String ([IO.File]::ReadAllText((Join-Path $state 'matcher.dpapi')).Trim())
    $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $env:QMS_QUOTE_KEY=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim()
        if ($env:QMS_QUOTE_KEY -notmatch '^0x[0-9a-fA-F]{64}$') { throw 'Invalid quote key' }
        $qs=ConvertTo-SecureString -String ([IO.File]::ReadAllText((Join-Path $state 'qlp-v122-a.dpapi')).Trim())
        $qp=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($qs)
        try{$env:QMS_QLP_KEY=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($qp).Trim();if($env:QMS_QLP_KEY -notmatch '^0x[0-9a-fA-F]{64}$'){throw 'Invalid QLP signing key'}}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($qp)}
        $env:QMS_EXCHANGE_STATE=$state; $env:PERP_PORT='5180'
        $backend=Start-Process node.exe -ArgumentList 'perpdex/backend/exchange-v123.js' -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru
    } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); Remove-Item Env:QMS_QUOTE_KEY -ErrorAction SilentlyContinue; Remove-Item Env:QMS_QLP_KEY -ErrorAction SilentlyContinue; Remove-Item Env:QMS_OLD_QLP_B_KEY -ErrorAction SilentlyContinue }
    $ready=$false
    for($i=0;$i -lt 45;$i++) { if($backend.HasExited){throw 'V12.3 quote backend exited. See error above.'}; try { $cfg=Invoke-RestMethod 'http://127.0.0.1:5180/perpdex/api/config' -TimeoutSec 2; if($cfg.version -eq 123){$ready=$true;break} } catch {}; Start-Sleep -Seconds 1 }
    if(-not $ready){throw 'Backend not ready.'}
    $ks=ConvertTo-SecureString -String ([IO.File]::ReadAllText((Join-Path $state 'publisher.dpapi')).Trim())
    $kp=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($ks)
    try {
        $env:QMS_KEEPER_KEY=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($kp).Trim()
        if($env:QMS_KEEPER_KEY -notmatch '^0x[0-9a-fA-F]{64}$'){throw 'Invalid keeper key'}
        $keeper=Start-Process node.exe -ArgumentList 'perpdex/backend/keeper-v123.js' -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru
    } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($kp); Remove-Item Env:QMS_KEEPER_KEY -ErrorAction SilentlyContinue; Remove-Item Env:QMS_QLP_KEY -ErrorAction SilentlyContinue; Remove-Item Env:QMS_OLD_QLP_B_KEY -ErrorAction SilentlyContinue }
    $env:QMS_PERP_ENABLED='1';$env:PERP_PORT='5180' 
    $vite=Start-Process node.exe -ArgumentList @('node_modules/vite/bin/vite.js','frontend','--host','127.0.0.1','--port','5273','--strictPort') -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru
    $ready=$false
    for($i=0;$i -lt 35;$i++){if($vite.HasExited){throw 'Vite exited.'};try{$c=Invoke-RestMethod 'http://127.0.0.1:5273/perpdex/api/config' -TimeoutSec 2;if(($c.version -eq 123) -and ($c.clearing -eq $cfg.clearing)){$ready=$true;break}}catch{};Start-Sleep -Seconds 1}
    if(-not $ready){throw 'Vite proxy could not reach V12.3. Check frontend/vite.config.js.'}
    Write-Host 'V12.3 READY: http://localhost:5273 | User pays gas | Treasury receives fees' -ForegroundColor Green
    try { $book=Invoke-RestMethod 'http://127.0.0.1:5273/perpdex/api/book' -TimeoutSec 15; $book.markets | Format-Table symbol,mark,fresh } catch { Write-Warning 'Live price source unavailable; no simulated prices.' }
    Start-Process 'http://localhost:5273'
    $warned=$false
    while((-not $vite.HasExited) -and (-not $backend.HasExited)){
        if($keeper.HasExited -and -not $warned){Write-Warning 'Keeper stopped. Market still available; pending Limit orders remain cancellable. Restart QMSwap to restart Keeper.';$warned=$true}
        Start-Sleep -Seconds 2
    }
    throw 'QMSwap process exited. See console.'
} finally {
    Remove-Item Env:QMS_QUOTE_KEY -ErrorAction SilentlyContinue; Remove-Item Env:QMS_QLP_KEY -ErrorAction SilentlyContinue; Remove-Item Env:QMS_OLD_QLP_B_KEY -ErrorAction SilentlyContinue
    foreach($p in @($vite,$backend,$keeper)){if($p -and (-not $p.HasExited)){Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue}}
    if($lock){$lock.Dispose()}
}