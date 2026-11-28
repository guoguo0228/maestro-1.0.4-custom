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
$Sandbox = Join-Path $PSScriptRoot '.sandbox_deploy_test'
if (Test-Path -LiteralPath $Sandbox) {
    Remove-Item -LiteralPath $Sandbox -Recurse -Force
}

try {
    $MockRelease = Join-Path $Sandbox 'mock_release'
    $MockSwSrc = Join-Path $MockRelease 'resources\solidworks-mcp\mcp-server'
    $MockInstall = Join-Path $Sandbox 'mock_maestro'
    $MockRes = Join-Path $MockInstall 'resources'
    $MockUnpacked = Join-Path $MockRes 'app.asar.unpacked'
    New-Item -ItemType Directory -Path $MockSwSrc -Force | Out-Null
    New-Item -ItemType Directory -Path $MockUnpacked -Force | Out-Null

    # Copy the 3 release PowerShell scripts into isolated mock_release
    Copy-Item -LiteralPath (Join-Path $ReleaseDir 'Install-MaestroCustom.ps1') -Destination $MockRelease
    Copy-Item -LiteralPath (Join-Path $ReleaseDir 'Verify-MaestroCustom.ps1') -Destination $MockRelease
    Copy-Item -LiteralPath (Join-Path $ReleaseDir 'Rollback-MaestroCustom.ps1') -Destination $MockRelease

    # Create mock solidworks-mcp runtime files
    [System.IO.File]::WriteAllText((Join-Path $MockSwSrc 'server.py'), "print('mock server')`n", (New-Object System.Text.UTF8Encoding($false)))
    [System.IO.File]::WriteAllText((Join-Path $MockSwSrc 'requirements.txt'), "mcp>=1.0.0`n", (New-Object System.Text.UTF8Encoding($false)))

    # Build minimal valid ASAR archives (v1.0.4 original vs v1.0.4 patched, plus v1.1.2-RC rejection test) via Node
    $origAsar = Join-Path $MockRes 'app.asar'
    $relAsar = Join-Path $MockRelease 'app.asar'
    $rcAsar = Join-Path $Sandbox 'rc112.app.asar'
    [System.IO.File]::WriteAllText((Join-Path $MockInstall 'Maestro.exe'), 'mock-exe', (New-Object System.Text.UTF8Encoding($false)))
    [System.IO.File]::WriteAllText((Join-Path $MockUnpacked 'dummy.node'), 'mock-node', (New-Object System.Text.UTF8Encoding($false)))

    $nodeScript = @'
const fs = require('fs');
const crypto = require('crypto');
function align4(n) { return n + ((4 - (n % 4)) % 4); }
function makeMinimalAsar(outPath, pkgObj, extraText) {
  const pkgBuf = Buffer.from(JSON.stringify(pkgObj, null, 2), 'utf8');
  const txtBuf = Buffer.from(extraText, 'utf8');
  const tree = {
    files: {
      dist: {
        files: {
          'marker.txt': {
            size: txtBuf.length,
            offset: '0',
            integrity: {
              algorithm: 'SHA256',
              hash: crypto.createHash('sha256').update(txtBuf).digest('hex'),
              blockSize: 4194304,
              blocks: [crypto.createHash('sha256').update(txtBuf).digest('hex')],
            },
          },
        },
      },
      'package.json': {
        size: pkgBuf.length,
        offset: String(txtBuf.length),
        integrity: {
          algorithm: 'SHA256',
          hash: crypto.createHash('sha256').update(pkgBuf).digest('hex'),
          blockSize: 4194304,
          blocks: [crypto.createHash('sha256').update(pkgBuf).digest('hex')],
        },
      },
    },
  };
  const jsonStr = JSON.stringify(tree);
  const jsonLen = Buffer.byteLength(jsonStr, 'utf8');
  const alignedLen = align4(jsonLen);
  const headerPayloadSize = 4 + alignedLen;
  const headerBuf = Buffer.alloc(4 + headerPayloadSize);
  headerBuf.writeUInt32LE(headerPayloadSize, 0);
  headerBuf.writeInt32LE(jsonLen, 4);
  headerBuf.write(jsonStr, 8, jsonLen, 'utf8');
  const sizeBuf = Buffer.alloc(8);
  sizeBuf.writeUInt32LE(4, 0);
  sizeBuf.writeUInt32LE(headerBuf.length, 4);
  fs.writeFileSync(outPath, Buffer.concat([sizeBuf, headerBuf, txtBuf, pkgBuf]));
}
makeMinimalAsar(process.argv[2], { name: 'maestro', version: '1.0.4' }, 'original-104');
makeMinimalAsar(process.argv[3], { name: 'maestro', version: '1.0.4', customBuild: 'sw-groupselect' }, 'patched-104');
makeMinimalAsar(process.argv[4], { name: 'maestro', version: '1.1.2-RC' }, 'rc-112');
'@
    $nodeScript | node - $origAsar $relAsar $rcAsar
    if ($LASTEXITCODE -ne 0) { throw 'Node mock ASAR generation failed' }

    $origSha = Get-FileSha256Lower $origAsar
    $relSha = Get-FileSha256Lower $relAsar

    # Generate manifest.json in mock_release using scripts/generate_release_manifest.js
    $manifestPath = Join-Path $MockRelease 'manifest.json'
    node (Join-Path $PSScriptRoot 'generate_release_manifest.js') --release-dir $MockRelease --output $manifestPath --require-app-asar --require-solidworks-mcp | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'generate_release_manifest.js failed' }

    # 1. Check PS 5.1 syntax parse for all 3 scripts
    foreach ($name in @('Install-MaestroCustom.ps1', 'Verify-MaestroCustom.ps1', 'Rollback-MaestroCustom.ps1')) {
        $p = Join-Path $MockRelease $name
        $tokens = $null; $parseErrs = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile($p, [ref]$tokens, [ref]$parseErrs)
        if ($parseErrs.Count -gt 0) {
            throw "Parse error in ${name}: $($parseErrs[0].Message)"
        }
    }

    # 2. Test version mismatch rejection (non-1.0.4 without -Force)
    $rcInstall = Join-Path $Sandbox 'mock_rc_install'
    New-Item -ItemType Directory -Path (Join-Path $rcInstall 'resources') -Force | Out-Null
    [System.IO.File]::WriteAllText((Join-Path $rcInstall 'Maestro.exe'), 'mock-exe')
    Copy-Item -LiteralPath $rcAsar -Destination (Join-Path $rcInstall 'resources\app.asar')
    $ErrorActionPreference = 'Continue'
    $rcOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $MockRelease 'Install-MaestroCustom.ps1') -MaestroDir $rcInstall 2>&1
    $rcExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($rcExit -eq 0) { throw 'Expected non-1.0.4 install without -Force to fail' }

    # 3. Run Install-MaestroCustom.ps1 under Windows PowerShell 5.1
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $MockRelease 'Install-MaestroCustom.ps1') -MaestroDir $MockInstall
    if ($LASTEXITCODE -ne 0) { throw 'Install-MaestroCustom.ps1 failed in PowerShell 5.1' }

    # 4. Run Verify-MaestroCustom.ps1 under both PowerShell 5.1 and pwsh
    $v1 = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $MockRelease 'Verify-MaestroCustom.ps1') -MaestroDir $MockInstall -Json
    if ($LASTEXITCODE -ne 0) { throw "Verify-MaestroCustom.ps1 failed in PowerShell 5.1: $v1" }
    $v2 = & pwsh -NoProfile -ExecutionPolicy Bypass -File (Join-Path $MockRelease 'Verify-MaestroCustom.ps1') -MaestroDir $MockInstall -Json
    if ($LASTEXITCODE -ne 0) { throw "Verify-MaestroCustom.ps1 failed in pwsh: $v2" }

    # 5. Test idempotent re-install preserves original backup
    & pwsh -NoProfile -ExecutionPolicy Bypass -File (Join-Path $MockRelease 'Install-MaestroCustom.ps1') -MaestroDir $MockInstall
    if ($LASTEXITCODE -ne 0) { throw 'Idempotent re-install failed' }
    $backupSha = Get-FileSha256Lower (Join-Path $MockRes 'app.asar.before-sw-groupselect')
    if ($backupSha -ne $origSha) { throw "Backup hash changed on re-install: $backupSha != $origSha" }

    # 6. Test tamper detection in Verify-MaestroCustom.ps1
    [System.IO.File]::AppendAllText((Join-Path $MockRes 'solidworks-mcp\mcp-server\server.py'), '# tampered')
    $ErrorActionPreference = 'Continue'
    $tamperOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $MockRelease 'Verify-MaestroCustom.ps1') -MaestroDir $MockInstall -Json 2>&1
    $tamperExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($tamperExit -eq 0) { throw 'Verify-MaestroCustom.ps1 failed to detect tampered solidworks-mcp file' }

    # 7. Test Rollback-MaestroCustom.ps1 (default keeps solidworks-mcp)
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $MockRelease 'Rollback-MaestroCustom.ps1') -MaestroDir $MockInstall
    if ($LASTEXITCODE -ne 0) { throw 'Rollback-MaestroCustom.ps1 failed' }
    $restoredSha = Get-FileSha256Lower $origAsar
    if ($restoredSha -ne $origSha) { throw "Restored hash mismatch: $restoredSha != $origSha" }
    if (-not (Test-Path -LiteralPath (Join-Path $MockRes 'solidworks-mcp'))) { throw 'Expected solidworks-mcp to be kept by default rollback' }

    # 8. Test Rollback-MaestroCustom.ps1 -RemoveResources
    & pwsh -NoProfile -ExecutionPolicy Bypass -File (Join-Path $MockRelease 'Install-MaestroCustom.ps1') -MaestroDir $MockInstall
    if ($LASTEXITCODE -ne 0) { throw 'Re-install before RemoveResources rollback failed' }
    & pwsh -NoProfile -ExecutionPolicy Bypass -File (Join-Path $MockRelease 'Rollback-MaestroCustom.ps1') -MaestroDir $MockInstall -RemoveResources
    if ($LASTEXITCODE -ne 0) { throw 'Rollback-MaestroCustom.ps1 -RemoveResources failed' }
    $restoredSha2 = Get-FileSha256Lower $origAsar
    if ($restoredSha2 -ne $origSha) { throw "Restored hash mismatch after RemoveResources: $restoredSha2 != $origSha" }
    if (Test-Path -LiteralPath (Join-Path $MockRes 'solidworks-mcp')) { throw 'solidworks-mcp was not removed by -RemoveResources' }

    Write-Output (@{
        deploySuiteVerified = $true
        powershell51AndPwsh7Tested = $true
        origSha = $origSha
        patchedSha = $relSha
        restoredSha = $restoredSha2
        tamperDetected = $true
        versionGuardDetected = $true
        idempotentBackupPreserved = $true
        removeResourcesTested = $true
    } | ConvertTo-Json -Depth 4)
}
finally {
    if (Test-Path -LiteralPath $Sandbox) {
        Remove-Item -LiteralPath $Sandbox -Recurse -Force -ErrorAction SilentlyContinue
    }
}
