#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$BaselineSource
)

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

function Write-Utf8([string]$Path, [string]$Text) {
    $parent = Split-Path -Parent $Path
    if (-not (Test-Path -LiteralPath $parent)) { $null = New-Item -ItemType Directory -Path $parent -Force }
    [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

$ReleaseDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'release'
$Sandbox = Join-Path $env:TEMP ("maestro-real-deploy-" + $PID + "-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
if (Test-Path -LiteralPath $Sandbox) { Remove-Item -LiteralPath $Sandbox -Recurse -Force }

try {
    $null = New-Item -ItemType Directory -Path $Sandbox -Force

    if ($BaselineSource) {
        if (-not (Test-Path -LiteralPath $BaselineSource -PathType Container)) {
            throw "BaselineSource is not a directory: $BaselineSource"
        }
        $BaselineDir = (Resolve-Path -LiteralPath $BaselineSource).Path
        $BaselineAsar = Join-Path $BaselineDir 'app.asar'
        $BaselineBackup = Join-Path $BaselineDir 'app.asar.before-sw-groupselect'
        $BaselineMeta = "$BaselineBackup.meta.json"
        $BaselineSwDir = Join-Path $BaselineDir 'solidworks-mcp'
        $PriorCustomSource = Join-Path $BaselineDir 'prior-custom.asar'
        if (-not (Test-Path -LiteralPath $BaselineAsar -PathType Leaf)) { throw "Missing baseline app.asar: $BaselineAsar" }
        if (-not (Test-Path -LiteralPath $BaselineBackup -PathType Leaf)) { throw "Missing baseline backup: $BaselineBackup" }
        if (-not (Test-Path -LiteralPath $PriorCustomSource -PathType Leaf)) { $PriorCustomSource = $null }
    }
    else {
        # Synthetic baseline: no live installation is read. The test exercises the
        # same install/verify/rollback paths with a minimum 1.0.4 ASAR.
        $BaselineDir = Join-Path $Sandbox 'synthetic-baseline'
        $null = New-Item -ItemType Directory -Path $BaselineDir -Force
        $BaselineAsar = Join-Path $BaselineDir 'app.asar'
        $BaselineBackup = Join-Path $BaselineDir 'app.asar.before-sw-groupselect'
        $BaselineMeta = "$BaselineBackup.meta.json"
        $BaselineSwDir = Join-Path $BaselineDir 'solidworks-mcp'
        $PriorCustomSource = Join-Path $BaselineDir 'prior-custom.asar'
        $null = New-Item -ItemType Directory -Path (Join-Path $BaselineSwDir 'mcp-server') -Force
        Write-Utf8 (Join-Path $BaselineSwDir 'mcp-server\server.py') 'print("synthetic baseline")'
        Write-Utf8 (Join-Path $BaselineSwDir 'mcp-server\requirements.txt') 'mcp>=1.0.0'

        $asarScript = Join-Path $Sandbox 'make-baseline-asar.js'
        $asarSource = @'
const fs = require('fs');
const crypto = require('crypto');
function align4(n) { return n + ((4 - (n % 4)) % 4); }
function make(outPath, pkg, text) {
  const pkgBuf = Buffer.from(JSON.stringify(pkg, null, 2), 'utf8');
  const txtBuf = Buffer.from(text, 'utf8');
  const hash = b => crypto.createHash('sha256').update(b).digest('hex');
  const tree = { files: {
    dist: { files: { 'marker.txt': { size: txtBuf.length, offset: '0', integrity: { algorithm: 'SHA256', hash: hash(txtBuf), blockSize: 4194304, blocks: [hash(txtBuf)] } } } },
    'package.json': { size: pkgBuf.length, offset: String(txtBuf.length), integrity: { algorithm: 'SHA256', hash: hash(pkgBuf), blockSize: 4194304, blocks: [hash(pkgBuf)] } }
  } };
  const json = JSON.stringify(tree);
  const jsonLen = Buffer.byteLength(json, 'utf8');
  const aligned = align4(jsonLen);
  const payload = 4 + aligned;
  const header = Buffer.alloc(4 + payload);
  header.writeUInt32LE(payload, 0);
  header.writeInt32LE(jsonLen, 4);
  header.write(json, 8, jsonLen, 'utf8');
  const size = Buffer.alloc(8);
  size.writeUInt32LE(4, 0);
  size.writeUInt32LE(header.length, 4);
  fs.writeFileSync(outPath, Buffer.concat([size, header, txtBuf, pkgBuf]));
}
make(process.argv[2], { name: 'maestro', version: '1.0.4' }, 'synthetic-104-baseline');
make(process.argv[3], { name: 'maestro', version: '1.0.4' }, 'synthetic-104-baseline-backup');
make(process.argv[4], { name: 'maestro', version: '1.0.4', customBuild: 'synthetic-prior-custom' }, 'synthetic-prior-custom');
'@
        Write-Utf8 $asarScript $asarSource
        & node $asarScript $BaselineAsar $BaselineBackup $PriorCustomSource
        if ($LASTEXITCODE -ne 0) { throw 'Synthetic baseline ASAR generation failed' }
        # The pre-upgrade backup represents the original baseline, so it must be
        # byte-identical to app.asar rather than a separate marker payload.
        Copy-Item -LiteralPath $BaselineAsar -Destination $BaselineBackup -Force
        $baselineSha = Get-FileSha256Lower $BaselineAsar
        Write-Utf8 $BaselineMeta ((@{ sourceAsarSha256 = $baselineSha; source = 'synthetic' } | ConvertTo-Json -Depth 3) + "`n")
    }

    $origSha = Get-FileSha256Lower $BaselineAsar
    $PriorCustomSha = if ($PriorCustomSource) { Get-FileSha256Lower $PriorCustomSource } else { '' }

    $MockInstall = Join-Path $Sandbox 'Maestro 1.0.4'
    $MockRes = Join-Path $MockInstall 'resources'
    $MockUnpacked = Join-Path $MockRes 'app.asar.unpacked'
    $null = New-Item -ItemType Directory -Path $MockUnpacked -Force
    Write-Utf8 (Join-Path $MockInstall 'Maestro.exe') 'sandbox-placeholder'
    Write-Utf8 (Join-Path $MockUnpacked 'placeholder.node') 'sandbox-node'

    $MockAsar = Join-Path $MockRes 'app.asar'
    Copy-Item -LiteralPath $BaselineAsar -Destination $MockAsar -Force

    $installScript = Join-Path $ReleaseDir 'Install-MaestroCustom.ps1'
    $verifyScript = Join-Path $ReleaseDir 'Verify-MaestroCustom.ps1'
    $rollbackScript = Join-Path $ReleaseDir 'Rollback-MaestroCustom.ps1'

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installScript -MaestroDir $MockInstall
    if ($LASTEXITCODE -ne 0) { throw 'Install-MaestroCustom.ps1 failed on release package' }
    $sw.Stop()
    $installMs = $sw.ElapsedMilliseconds
    $installedSha = Get-FileSha256Lower $MockAsar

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

    $sw.Restart()
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $rollbackScript -MaestroDir $MockInstall
    if ($LASTEXITCODE -ne 0) { throw 'Rollback-MaestroCustom.ps1 failed' }
    $sw.Stop()
    $rollbackKeepMs = $sw.ElapsedMilliseconds
    $restoredShaKeep = Get-FileSha256Lower $MockAsar
    if ($restoredShaKeep -ne $origSha) { throw "Restored SHA mismatch: $restoredShaKeep != $origSha" }
    if (-not (Test-Path -LiteralPath (Join-Path $MockRes 'solidworks-mcp'))) { throw 'Expected solidworks-mcp kept on default rollback' }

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

    $upgradeResult = $null
    if ($PriorCustomSource) {
        $MockUpgrade = Join-Path $Sandbox 'Maestro 1.0.4 Upgrade'
        $MockUpgRes = Join-Path $MockUpgrade 'resources'
        $MockUpgUnpacked = Join-Path $MockUpgRes 'app.asar.unpacked'
        $null = New-Item -ItemType Directory -Path $MockUpgUnpacked -Force
        Write-Utf8 (Join-Path $MockUpgrade 'Maestro.exe') 'sandbox-placeholder'
        Write-Utf8 (Join-Path $MockUpgUnpacked 'placeholder.node') 'sandbox-node'

        $MockUpgAsar = Join-Path $MockUpgRes 'app.asar'
        $MockUpgBackup = Join-Path $MockUpgRes 'app.asar.before-sw-groupselect'
        Copy-Item -LiteralPath $PriorCustomSource -Destination $MockUpgAsar -Force
        Copy-Item -LiteralPath $BaselineBackup -Destination $MockUpgBackup -Force
        if (Test-Path -LiteralPath $BaselineMeta -PathType Leaf) {
            Copy-Item -LiteralPath $BaselineMeta -Destination "$MockUpgBackup.meta.json" -Force
        }
        if (Test-Path -LiteralPath $BaselineSwDir -PathType Container) {
            Copy-Item -LiteralPath $BaselineSwDir -Destination (Join-Path $MockUpgRes 'solidworks-mcp') -Recurse -Force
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
            priorCustomSha = $PriorCustomSha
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
        baselineSourcePath = $BaselineDir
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
