#requires -Version 5.1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
$ReleaseDir = Join-Path $RepoRoot 'release'
$Sandbox = Join-Path $env:TEMP ("maestro-external-deploy-" + $PID + "-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$PackageRoot = Join-Path $Sandbox 'package'
$TargetRoot = Join-Path $Sandbox 'target'

function Write-Utf8([string]$Path, [string]$Text) {
    $parent = Split-Path -Parent $Path
    if (-not (Test-Path -LiteralPath $parent)) { $null = New-Item -ItemType Directory -Path $parent -Force }
    [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

function Get-Sha([string]$Path) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try { return ([System.BitConverter]::ToString($sha.ComputeHash($fs)) -replace '-', '').ToLowerInvariant() }
    finally { $fs.Dispose(); $sha.Dispose() }
}

function Invoke-Node([string[]]$Arguments) {
    & node @Arguments
    if ($LASTEXITCODE -ne 0) { throw "node failed: $($Arguments -join ' ')" }
}

try {
    $null = New-Item -ItemType Directory -Path (Join-Path $PackageRoot 'resources\solidworks-mcp\mcp-server') -Force
    $null = New-Item -ItemType Directory -Path (Join-Path $PackageRoot 'resources\prompts\core') -Force
    $null = New-Item -ItemType Directory -Path (Join-Path $PackageRoot 'resources\app.asar.unpacked\dist\main') -Force
    $null = New-Item -ItemType Directory -Path (Join-Path $PackageRoot 'resources\app.asar.unpacked\dist\shared') -Force
    $null = New-Item -ItemType Directory -Path (Join-Path $TargetRoot 'resources\app.asar.unpacked\dist') -Force
    $null = New-Item -ItemType Directory -Path (Join-Path $TargetRoot 'resources\prompts\core') -Force

    Copy-Item -LiteralPath (Join-Path $ReleaseDir 'Install-MaestroCustom.ps1') -Destination (Join-Path $PackageRoot 'Install-MaestroCustom.ps1') -Force
    Copy-Item -LiteralPath (Join-Path $ReleaseDir 'Verify-MaestroCustom.ps1') -Destination (Join-Path $PackageRoot 'Verify-MaestroCustom.ps1') -Force
    Copy-Item -LiteralPath (Join-Path $ReleaseDir 'Rollback-MaestroCustom.ps1') -Destination (Join-Path $PackageRoot 'Rollback-MaestroCustom.ps1') -Force

    Write-Utf8 (Join-Path $PackageRoot 'resources\solidworks-mcp\mcp-server\server.py') 'print("release sw")'
    Write-Utf8 (Join-Path $PackageRoot 'resources\solidworks-mcp\mcp-server\requirements.txt') 'mcp>=1.0.0'
    Write-Utf8 (Join-Path $PackageRoot 'resources\prompts\core\_file-access-rules.md') 'NEW RULES'
    Write-Utf8 (Join-Path $PackageRoot 'resources\prompts\core\maestro-system-prompt.md') 'NEW SYSTEM'
    Write-Utf8 (Join-Path $PackageRoot 'resources\maestro-cli.js') 'NEW CLI'
    Write-Utf8 (Join-Path $PackageRoot 'resources\app.asar.unpacked\dist\main\new-runtime.js') 'NEW RUNTIME'
    Write-Utf8 (Join-Path $PackageRoot 'resources\app.asar.unpacked\dist\shared\new-shared.js') 'NEW SHARED'
    Write-Utf8 (Join-Path $PackageRoot 'resources\app.asar.unpacked\dist\new-only.js') 'NEW ONLY'

    Write-Utf8 (Join-Path $TargetRoot 'Maestro.exe') 'mock-exe'
    Write-Utf8 (Join-Path $TargetRoot 'resources\app.asar.unpacked\dummy.node') 'mock-node'
    Write-Utf8 (Join-Path $TargetRoot 'resources\app.asar.unpacked\dist\old-only.js') 'OLD ONLY'
    Write-Utf8 (Join-Path $TargetRoot 'resources\prompts\core\_file-access-rules.md') 'OLD RULES'
    Write-Utf8 (Join-Path $TargetRoot 'resources\maestro-cli.js') 'OLD CLI'

    $asarScript = Join-Path $Sandbox 'make-minimal-asar.js'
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
make(process.argv[2], { name: 'maestro', version: '1.0.4' }, 'original-104');
make(process.argv[3], { name: 'maestro', version: '1.0.4', customBuild: 'release-external' }, 'release-external-104');
'@
    Write-Utf8 $asarScript $asarSource
    Write-Utf8 (Join-Path $PackageRoot 'manifest-source.txt') 'temp'
    $origAsar = Join-Path $TargetRoot 'resources\app.asar'
    $releaseAsar = Join-Path $PackageRoot 'app.asar'
    Invoke-Node @($asarScript, $origAsar, $releaseAsar)

    $manifestPath = Join-Path $PackageRoot 'manifest.json'
    Invoke-Node @(
        (Join-Path $PSScriptRoot 'generate_release_manifest.js'),
        '--release-dir', $PackageRoot,
        '--output', $manifestPath,
        '--require-app-asar',
        '--require-solidworks-mcp',
        '--require-external-resources'
    )

    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if (-not $manifest.resources.externalResources.present -or $manifest.resources.externalResources.fileCount -le 0) {
        throw 'Manifest did not contain externalResources'
    }

    $shell = if ($PSVersionTable.PSEdition -eq 'Core') { (Get-Command pwsh).Source } else { (Get-Command powershell.exe).Source }
    $install = Join-Path $PackageRoot 'Install-MaestroCustom.ps1'
    $verify = Join-Path $PackageRoot 'Verify-MaestroCustom.ps1'
    $rollback = Join-Path $PackageRoot 'Rollback-MaestroCustom.ps1'

    $installOutput = & $shell -NoProfile -ExecutionPolicy Bypass -File $install -MaestroDir $TargetRoot 2>&1
    if ($LASTEXITCODE -ne 0) { throw "Install failed: $($installOutput -join "`n")" }

    $verifyText = & $shell -NoProfile -ExecutionPolicy Bypass -File $verify -MaestroDir $TargetRoot -ManifestPath $manifestPath -Json 2>&1
    if ($LASTEXITCODE -ne 0) { throw "Verify failed: $($verifyText -join "`n")" }
    $verifyResult = ($verifyText -join "`n") | ConvertFrom-Json
    if (-not $verifyResult.ok) { throw 'Verify result was not ok' }
    if ($verifyResult.externalResources.verifiedFiles -ne $manifest.resources.externalResources.fileCount) { throw 'External verified file count mismatch' }

    $tamperPath = Join-Path $TargetRoot 'resources\prompts\core\maestro-system-prompt.md'
    [System.IO.File]::AppendAllText($tamperPath, 'TAMPER', (New-Object System.Text.UTF8Encoding($false)))
    $tamperText = & $shell -NoProfile -ExecutionPolicy Bypass -File $verify -MaestroDir $TargetRoot -ManifestPath $manifestPath -Json 2>&1
    if ($LASTEXITCODE -eq 0) { throw 'Verify failed to detect tampering' }

    $rollbackOutput = & $shell -NoProfile -ExecutionPolicy Bypass -File $rollback -MaestroDir $TargetRoot 2>&1
    if ($LASTEXITCODE -ne 0) { throw "Rollback failed: $($rollbackOutput -join "`n")" }

    $oldRules = Join-Path $TargetRoot 'resources\prompts\core\_file-access-rules.md'
    $oldCli = Join-Path $TargetRoot 'resources\maestro-cli.js'
    $newOnly = Join-Path $TargetRoot 'resources\app.asar.unpacked\dist\new-only.js'
    $newRuntime = Join-Path $TargetRoot 'resources\app.asar.unpacked\dist\main\new-runtime.js'
    $newShared = Join-Path $TargetRoot 'resources\app.asar.unpacked\dist\shared\new-shared.js'
    $backup = Join-Path $TargetRoot 'resources\app.asar.before-sw-groupselect'
    $targetAsar = Join-Path $TargetRoot 'resources\app.asar'
    $swDir = Join-Path $TargetRoot 'resources\solidworks-mcp'

    if ((Get-Content -LiteralPath $oldRules -Raw) -ne 'OLD RULES') { throw 'Old prompt was not restored' }
    if ((Get-Content -LiteralPath $oldCli -Raw) -ne 'OLD CLI') { throw 'Old CLI was not restored' }
    if (Test-Path -LiteralPath $newOnly) { throw 'New external file was not removed' }
    if (Test-Path -LiteralPath $newRuntime) { throw 'New runtime file was not removed' }
    if (Test-Path -LiteralPath $newShared) { throw 'New shared file was not removed' }
    if (-not (Test-Path -LiteralPath $backup -PathType Leaf)) { throw 'app.asar backup was not preserved' }
    if (-not (Test-Path -LiteralPath $swDir -PathType Container)) { throw 'solidworks-mcp was not preserved by default rollback' }
    if ((Get-Sha $targetAsar) -ne (Get-Sha $backup)) { throw 'Restored app.asar does not match backup' }

    $result = [ordered]@{
        shell = $shell
        psEdition = $PSVersionTable.PSEdition
        externalFiles = [int]$manifest.resources.externalResources.fileCount
        generatedManifest = $true
        install = $true
        verify = $true
        tamperDetected = $true
        rollback = $true
        oldFilesRestored = $true
        newFilesRemoved = $true
        appAsarBackupPreserved = $true
        solidworksMcpPreserved = $true
        sandbox = $Sandbox
    }
    $result | ConvertTo-Json -Depth 4
}
finally {
    if (Test-Path -LiteralPath $Sandbox) {
        Remove-Item -LiteralPath $Sandbox -Recurse -Force -ErrorAction SilentlyContinue
    }
}
