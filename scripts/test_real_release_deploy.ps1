#requires -Version 5.1
$ErrorActionPreference = 'Stop'

function Get-FileSha256Lower([string]$Path) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        $hashBytes = $sha.ComputeHash($fs)
        return ([System.BitConverter]::ToString($hashBytes) -replace '-', '').ToLowerInvariant()
    }
    finally {
        $fs.Dispose()
        $sha.Dispose()
    }
}

$ReleaseDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'release'
$LiveResDir = 'C:\Program Files\Maestro 1.0.4\resources'
$LiveAsar = Join-Path $LiveResDir 'app.asar'
$LiveBackupAsar = Join-Path $LiveResDir 'app.asar.before-sw-groupselect'
$LiveBackupMeta = "$LiveBackupAsar.meta.json"
$LiveSwDir = Join-Path $LiveResDir 'solidworks-mcp'
$Sandbox = Join-Path $PSScriptRoot '.sandbox_real_deploy'

$BaselineSource = $null
if (Test-Path -LiteralPath $LiveBackupAsar -PathType Leaf) {
    $candSha = Get-FileSha256Lower $LiveBackupAsar
    if ($candSha.StartsWith('36dec301')) {
        $BaselineSource = $LiveBackupAsar
    }
}
if (-not $BaselineSource -and (Test-Path -LiteralPath $LiveAsar -PathType Leaf)) {
    $candSha = Get-FileSha256Lower $LiveAsar
    if ($candSha.StartsWith('36dec301')) {
        $BaselineSource = $LiveAsar
    }
}
if (-not $BaselineSource) {
    throw "Could not locate original Maestro 1.0.4 baseline (36dec301...) under $LiveResDir"
}

$PriorCustomSource = $null
$LiveAsarSha = if (Test-Path -LiteralPath $LiveAsar -PathType Leaf) { Get-FileSha256Lower $LiveAsar } else { '' }
if ($LiveAsarSha -and -not $LiveAsarSha.StartsWith('36dec301')) {
    $PriorCustomSource = $LiveAsar
}

if (Test-Path -LiteralPath $Sandbox) {
    Remove-Item -LiteralPath $Sandbox -Recurse -Force
}

try {
    $MockInstall = Join-Path $Sandbox 'Maestro 1.0.4'
    $MockRes = Join-Path $MockInstall 'resources'
    $MockUnpacked = Join-Path $MockRes 'app.asar.unpacked'
    New-Item -ItemType Directory -Path $MockUnpacked -Force | Out-Null
    [System.IO.File]::WriteAllText((Join-Path $MockInstall 'Maestro.exe'), 'sandbox-placeholder', (New-Object System.Text.UTF8Encoding($false)))
    [System.IO.File]::WriteAllText((Join-Path $MockUnpacked 'placeholder.node'), 'sandbox-node', (New-Object System.Text.UTF8Encoding($false)))

    $MockAsar = Join-Path $MockRes 'app.asar'
    Copy-Item -LiteralPath $BaselineSource -Destination $MockAsar -Force
    $origSha = Get-FileSha256Lower $MockAsar

    $installScript = Join-Path $ReleaseDir 'Install-MaestroCustom.ps1'
    $verifyScript = Join-Path $ReleaseDir 'Verify-MaestroCustom.ps1'
    $rollbackScript = Join-Path $ReleaseDir 'Rollback-MaestroCustom.ps1'

    # 1. Path A: Fresh install from 36dec301 baseline (Windows PowerShell 5.1)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installScript -MaestroDir $MockInstall
    if ($LASTEXITCODE -ne 0) { throw 'Install-MaestroCustom.ps1 failed on real package' }
    $sw.Stop()
    $installMs = $sw.ElapsedMilliseconds
    $installedSha = Get-FileSha256Lower $MockAsar

    # 2. Verify (PowerShell 5.1 and pwsh 7)
    $sw.Restart()
    $verifyJson51 = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $verifyScript -MaestroDir $MockInstall -Json
    if ($LASTEXITCODE -ne 0) { throw "Verify-MaestroCustom.ps1 (PS 5.1) failed: $verifyJson51" }
    $sw.Stop()
    $verify51Ms = $sw.ElapsedMilliseconds

    $sw.Restart()
    $verifyJson7 = & pwsh -NoProfile -ExecutionPolicy Bypass -File $verifyScript -MaestroDir $MockInstall -Json
    if ($LASTEXITCODE -ne 0) { throw "Verify-MaestroCustom.ps1 (pwsh 7) failed: $verifyJson7" }
    $sw.Stop()
    $verify7Ms = $sw.ElapsedMilliseconds

    $verifyObj = ($verifyJson7 -join "`n") | ConvertFrom-Json
    $swDeployedCount = (Get-ChildItem -LiteralPath (Join-Path $MockRes 'solidworks-mcp') -Recurse -File).Count

    # 3. Rollback (default keeps solidworks-mcp) in PS 5.1
    $sw.Restart()
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $rollbackScript -MaestroDir $MockInstall
    if ($LASTEXITCODE -ne 0) { throw 'Rollback-MaestroCustom.ps1 failed' }
    $sw.Stop()
    $rollbackKeepMs = $sw.ElapsedMilliseconds
    $restoredShaKeep = Get-FileSha256Lower $MockAsar
    if ($restoredShaKeep -ne $origSha) { throw "Restored SHA mismatch: $restoredShaKeep != $origSha" }
    if (-not (Test-Path -LiteralPath (Join-Path $MockRes 'solidworks-mcp'))) { throw 'Expected solidworks-mcp kept on default rollback' }

    # 4. Re-install & Rollback -RemoveResources in pwsh 7
    & pwsh -NoProfile -ExecutionPolicy Bypass -File $installScript -MaestroDir $MockInstall | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Re-install before RemoveResources failed' }
    $sw.Restart()
    & pwsh -NoProfile -ExecutionPolicy Bypass -File $rollbackScript -MaestroDir $MockInstall -RemoveResources
    if ($LASTEXITCODE -ne 0) { throw 'Rollback-MaestroCustom.ps1 -RemoveResources failed' }
    $sw.Stop()
    $rollbackCleanMs = $sw.ElapsedMilliseconds
    $restoredShaClean = Get-FileSha256Lower $MockAsar
    if ($restoredShaClean -ne $origSha) { throw "Restored SHA mismatch after -RemoveResources: $restoredShaClean != $origSha" }
    if (Test-Path -LiteralPath (Join-Path $MockRes 'solidworks-mcp')) { throw 'Expected solidworks-mcp removed by -RemoveResources' }

    # 5. Path B: Direct upgrade when prior custom app.asar + original 36dec301 backup already exist
    $upgradeResult = $null
    if ($PriorCustomSource) {
        $MockUpgrade = Join-Path $Sandbox 'Maestro 1.0.4 Upgrade'
        $MockUpgRes = Join-Path $MockUpgrade 'resources'
        $MockUpgUnpacked = Join-Path $MockUpgRes 'app.asar.unpacked'
        New-Item -ItemType Directory -Path $MockUpgUnpacked -Force | Out-Null
        [System.IO.File]::WriteAllText((Join-Path $MockUpgrade 'Maestro.exe'), 'sandbox-placeholder', (New-Object System.Text.UTF8Encoding($false)))
        [System.IO.File]::WriteAllText((Join-Path $MockUpgUnpacked 'placeholder.node'), 'sandbox-node', (New-Object System.Text.UTF8Encoding($false)))

        $MockUpgAsar = Join-Path $MockUpgRes 'app.asar'
        $MockUpgBackup = Join-Path $MockUpgRes 'app.asar.before-sw-groupselect'
        Copy-Item -LiteralPath $PriorCustomSource -Destination $MockUpgAsar -Force
        Copy-Item -LiteralPath $BaselineSource -Destination $MockUpgBackup -Force
        if (Test-Path -LiteralPath $LiveBackupMeta -PathType Leaf) {
            Copy-Item -LiteralPath $LiveBackupMeta -Destination "$MockUpgBackup.meta.json" -Force
        }
        if (Test-Path -LiteralPath $LiveSwDir -PathType Container) {
            Copy-Item -LiteralPath $LiveSwDir -Destination (Join-Path $MockUpgRes 'solidworks-mcp') -Recurse -Force
        }

        $sw.Restart()
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installScript -MaestroDir $MockUpgrade
        if ($LASTEXITCODE -ne 0) { throw 'Install-MaestroCustom.ps1 upgrade from prior custom build failed' }
        $sw.Stop()
        $upgInstallMs = $sw.ElapsedMilliseconds

        $upgInstalledSha = Get-FileSha256Lower $MockUpgAsar
        $upgBackupSha = Get-FileSha256Lower $MockUpgBackup
        if ($upgInstalledSha -ne $installedSha) { throw "Upgrade installed SHA mismatch: $upgInstalledSha != $installedSha" }
        if ($upgBackupSha -ne $origSha) { throw "Upgrade overwrote original backup: $upgBackupSha != $origSha" }

        $upgVerifyJson = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $verifyScript -MaestroDir $MockUpgrade -Json
        if ($LASTEXITCODE -ne 0) { throw "Verify-MaestroCustom.ps1 failed on upgraded sandbox: $upgVerifyJson" }
        $upgVerifyObj = ($upgVerifyJson -join "`n") | ConvertFrom-Json

        $sw.Restart()
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $rollbackScript -MaestroDir $MockUpgrade -RemoveResources
        if ($LASTEXITCODE -ne 0) { throw 'Rollback-MaestroCustom.ps1 failed on upgraded sandbox' }
        $sw.Stop()
        $upgRollbackMs = $sw.ElapsedMilliseconds

        $upgRestoredSha = Get-FileSha256Lower $MockUpgAsar
        if ($upgRestoredSha -ne $origSha) { throw "Upgrade rollback SHA mismatch: $upgRestoredSha != $origSha" }
        if (Test-Path -LiteralPath (Join-Path $MockUpgRes 'solidworks-mcp')) { throw 'Expected solidworks-mcp removed after upgrade rollback -RemoveResources' }

        $upgradeResult = @{
            priorCustomSha = $LiveAsarSha
            upgradeInstalledSha = $upgInstalledSha
            upgradeBackupSha = $upgBackupSha
            backupOriginPreserved = ($upgBackupSha -eq $origSha)
            verifyOk = [bool]$upgVerifyObj.ok
            verifyFiles = $upgVerifyObj.solidworksMcp.verifiedFiles
            restoredToOriginalBaseline = ($upgRestoredSha -eq $origSha)
            timingsMs = @{
                upgradeInstall = $upgInstallMs
                upgradeRollbackRemoveResources = $upgRollbackMs
            }
        }
    }

    Write-Output (@{
        realSandboxPassed = $true
        baselineSourcePath = $BaselineSource
        priorCustomSourcePath = $PriorCustomSource
        upgradePathTested = [bool]($null -ne $upgradeResult)
        origSha = $origSha
        installedSha = $installedSha
        restoredShaKeep = $restoredShaKeep
        restoredShaClean = $restoredShaClean
        swFilesDeployedCount = $swDeployedCount
        verifyResult = $verifyObj
        upgradeResult = $upgradeResult
        timingsMs = @{
            install = $installMs
            verifyPs51 = $verify51Ms
            verifyPwsh7 = $verify7Ms
            rollbackKeep = $rollbackKeepMs
            rollbackRemoveResources = $rollbackCleanMs
        }
    } | ConvertTo-Json -Depth 6)
}
finally {
    if (Test-Path -LiteralPath $Sandbox) {
        Remove-Item -LiteralPath $Sandbox -Recurse -Force -ErrorAction SilentlyContinue
    }
}
