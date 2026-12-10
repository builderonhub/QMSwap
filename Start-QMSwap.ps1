param(
    [switch]$EnablePerpBackend
)

$ErrorActionPreference = "Stop"

Set-Location -LiteralPath $PSScriptRoot

$state = Join-Path $env:LOCALAPPDATA "QMSwap\QMS19480"
$configFile = Join-Path $state "backend-config.json"
$keyFile = Join-Path $state "matcher.dpapi"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host " QMSWAP - UNIFIED TESTNET STARTUP" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

foreach ($file in @($configFile,$keyFile)) {
    if (-not (Test-Path -LiteralPath $file)) {
        throw "Missing deployment configuration: $file"
    }
}

$cfg = Get-Content -LiteralPath $configFile -Raw |
    ConvertFrom-Json

if ($cfg.chainId -ne 19480) {
    throw "Expected QMS Testnet chain 19480."
}

foreach ($field in @("clearing","oracle","collateral","matcher")) {
    if ($cfg.$field -notmatch '^0x[a-fA-F0-9]{40}$') {
        throw "Invalid deployment field: $field"
    }
}

if ($cfg.publicRpc -notmatch '^https?://') {
    throw "Invalid RPC URL."
}

Write-Host "[1/4] Restoring encrypted Matcher wallet..." -ForegroundColor Yellow

$encrypted = [IO.File]::ReadAllText($keyFile).Trim()

$secure = ConvertTo-SecureString -String $encrypted

$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(
    $secure
)

try {
    $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
        $ptr
    )

    if ($key -notmatch '^0x[a-fA-F0-9]{64}$') {
        throw "Invalid Matcher key."
    }

    $env:PERP_MATCHER_KEY = $key
}
finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $key = $null
}

try {
    Write-Host "[2/4] Loading QMS Testnet configuration..." -ForegroundColor Yellow

    $env:QMS_RPC_URL = $cfg.publicRpc
    $env:PERP_PUBLIC_RPC_URL = $cfg.publicRpc
    $env:PERP_USDC_ADDRESS = $cfg.collateral
    $env:PERP_CLEARING_ADDRESS = $cfg.clearing
    $env:PERP_ORACLE_ADDRESS = $cfg.oracle
    $env:PERP_PORT = "5180"
    $env:QMS_PORT = "5273"
    $env:QMS_V6_STATE = $state

    Write-Host "[3/4] Verifying Matcher identity..." -ForegroundColor Yellow

    $address = (& node.exe (Join-Path $PSScriptRoot 'scripts\verify-matcher-v65.cjs') |
        Out-String).Trim()

    if ($LASTEXITCODE -ne 0) {
        throw "Matcher validation failed."
    }

    if ($address.ToLowerInvariant() -ne
        $cfg.matcher.ToLowerInvariant()) {
        throw "Matcher wallet does not match deployment."
    }

    foreach ($port in @(5273,5180)) {
        $listener = Get-NetTCPConnection `
            -LocalPort $port `
            -State Listen `
            -ErrorAction SilentlyContinue

        if ($listener) {
            $listener |
                Select-Object LocalPort,OwningProcess |
                Format-Table

            throw "Port $port occupied. Stop the old QMSwap service first."
        }
    }

    Write-Host "[4/4] Starting frontend and backend..." -ForegroundColor Yellow

    Write-Host ""
    Write-Host "========================================" -ForegroundColor Green
    Write-Host " QMSWAP TESTNET CONFIGURATION READY" -ForegroundColor Green
    Write-Host "========================================" -ForegroundColor Green
    Write-Host "Network  : QMS Testnet"
    Write-Host "Chain ID : 19480"
    Write-Host "Matcher  : $address"
    Write-Host "Clearing : $($cfg.clearing)"
    Write-Host "Oracle   : $($cfg.oracle)"
    Write-Host "Frontend : http://127.0.0.1:5273"
    Write-Host "Backend  : Port 5180"
    Write-Host "========================================" -ForegroundColor Green

    powershell.exe -NoProfile -ExecutionPolicy Bypass `
        -File "$PSScriptRoot\Start-QMSwap-Core.ps1" `
        -EnablePerpBackend

    if ($LASTEXITCODE -ne 0) {
        throw "QMSwap core launcher failed."
    }
}
finally {
    Remove-Item Env:PERP_MATCHER_KEY `
        -ErrorAction SilentlyContinue
}