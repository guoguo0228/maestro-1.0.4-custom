#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$MaestroDir,
    [string]$ManifestPath,
    [string]$BackupName = 'app.asar.before-sw-groupselect',
    [string]$ExternalBackupDirName = 'maestro-external-backup',
    [switch]$Force,
    [switch]$StartMaestro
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

function Read-AsarPackageJson([string]$AsarPath) {
    $fs = [System.IO.File]::Open($AsarPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        $head = New-Object byte[] 16
        if ($fs.Read($head, 0, 16) -ne 16) { throw "ASAR 文件头过短: $AsarPath" }
        $u0 = [System.BitConverter]::ToUInt32($head, 0)
        $headerSize = [System.BitConverter]::ToUInt32($head, 4)
        $jsonLen = [System.BitConverter]::ToUInt32($head, 12)
        if ($u0 -ne 4 -or $jsonLen -le 2 -or $headerSize -lt $jsonLen) { throw "ASAR 文件头结构无效: $AsarPath" }
        $jsonBytes = New-Object byte[] $jsonLen
        $readJson = 0
        while ($readJson -lt $jsonLen) {
            $n = $fs.Read($jsonBytes, $readJson, $jsonLen - $readJson)
            if ($n -le 0) { throw "读取 ASAR 目录 JSON 失败: $AsarPath" }
            $readJson += $n
        }
        $tree = [System.Text.Encoding]::UTF8.GetString($jsonBytes) | ConvertFrom-Json
        $pkgNode = $tree.files.'package.json'
        if (-not $pkgNode -or -not $pkgNode.size -or ($null -eq $pkgNode.offset)) { throw "ASAR 内缺少 package.json: $AsarPath" }
        $dataStart = [int64]8 + [int64]$headerSize
        $null = $fs.Seek($dataStart + [int64]$pkgNode.offset, [System.IO.SeekOrigin]::Begin)
        $pkgBytes = New-Object byte[] ([int]$pkgNode.size)
        $readPkg = 0
        while ($readPkg -lt [int]$pkgNode.size) {
            $n = $fs.Read($pkgBytes, $readPkg, [int]$pkgNode.size - $readPkg)
            if ($n -le 0) { throw "读取 ASAR 内 package.json 内容失败: $AsarPath" }
            $readPkg += $n
        }
        return ([System.Text.Encoding]::UTF8.GetString($pkgBytes) | ConvertFrom-Json)
    }
    finally {
        $fs.Dispose()
    }
}

function Resolve-MaestroDirectory([string]$ExplicitDir, [switch]$AllowNon104) {
    $candidates = New-Object System.Collections.Generic.List[string]
    if ($ExplicitDir) {
        $candidates.Add($ExplicitDir)
    }
    else {
        foreach ($p in @(
            (Join-Path $env:ProgramFiles 'Maestro 1.0.4'),
            (Join-Path $env:ProgramFiles 'Maestro'),
            (Join-Path $env:LOCALAPPDATA 'Programs\Maestro'),
            (Join-Path ${env:ProgramFiles(x86)} 'Maestro 1.0.4'),
            (Join-Path ${env:ProgramFiles(x86)} 'Maestro')
        )) {
            if ($p -and -not $candidates.Contains($p)) { $candidates.Add($p) }
        }
    }
    foreach ($dir in $candidates) {
        if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { continue }
        $exe = Join-Path $dir 'Maestro.exe'
        $asar = Join-Path $dir 'resources\app.asar'
        if (-not (Test-Path -LiteralPath $exe) -or -not (Test-Path -LiteralPath $asar)) { continue }
        try {
            $pkg = Read-AsarPackageJson $asar
            if (($pkg.name -eq 'maestro' -and $pkg.version -eq '1.0.4') -or ($ExplicitDir -and $AllowNon104)) {
                return @{ Dir = (Resolve-Path -LiteralPath $dir).Path; Version = $pkg.version }
            }
        } catch {}
    }
    throw "未检测到 Maestro 1.0.4 安装目录，请通过 -MaestroDir 显式指定。"
}

function Assert-MaestroStopped([string]$MaestroExePath, [string]$TargetAsarPath) {
    $procs = @(Get-Process -Name 'Maestro' -ErrorAction SilentlyContinue)
    foreach ($p in $procs) {
        $pPath = $null
        try { $pPath = $p.Path } catch {}
        if (-not $pPath -or ($pPath -ieq $MaestroExePath)) {
            throw "检测到 Maestro 仍在运行 (PID $($p.Id))，请先退出后重试。"
        }
    }
    $lockCheck = [System.IO.File]::Open($TargetAsarPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    $lockCheck.Dispose()
}

function Assert-DirectoryWritable([string]$DirPath) {
    $probe = Join-Path $DirPath ".maestro-write-probe.$PID.tmp"
    [System.IO.File]::WriteAllText($probe, 'ok')
    Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
}

function Assert-SafeRelPath([string]$RelPath) {
    if ([string]::IsNullOrWhiteSpace($RelPath) -or $RelPath -match '(^|[\\/])\.\.([\\/]|$)' -or [System.IO.Path]::IsPathRooted($RelPath)) {
        throw "非法相对资源路径: $RelPath"
    }
}

function Verify-ExpectedFiles([string]$RootDir, $ExpectedFiles, [string]$Label) {
    foreach ($entry in $ExpectedFiles) {
        Assert-SafeRelPath $entry.path
        $fullPath = Join-Path $RootDir ($entry.path -replace '/', '\')
        if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
            throw "缺少 $Label 文件: $fullPath"
        }
        $item = Get-Item -LiteralPath $fullPath
        if ($item.Length -ne [int64]$entry.size) {
            throw "$Label 文件大小不匹配 ($($entry.path)): 实际 $($item.Length) != 预期 $($entry.size)"
        }
        $sha = Get-FileSha256Lower $fullPath
        if ($sha -ne $entry.sha256.ToLowerInvariant()) {
            throw "$Label 文件 SHA-256 不匹配 ($($entry.path)): 实际 $sha != 预期 $($entry.sha256)"
        }
    }
}

function Atomic-CopyFile([string]$SourcePath, [string]$DestPath, [string]$ExpectedSha256) {
    $parent = Split-Path -Parent $DestPath
    if (-not (Test-Path -LiteralPath $parent -PathType Container)) {
        $null = New-Item -ItemType Directory -Path $parent -Force
    }
    $staging = "$DestPath.staging.$PID.tmp"
    $replaceTmp = "$DestPath.replace-tmp.$PID"
    try {
        Copy-Item -LiteralPath $SourcePath -Destination $staging -Force
        if ($ExpectedSha256) {
            $sha = Get-FileSha256Lower $staging
            if ($sha -ne $ExpectedSha256.ToLowerInvariant()) {
                throw "暂存校验失败: $sha != $ExpectedSha256"
            }
        }
        if (Test-Path -LiteralPath $DestPath -PathType Leaf) {
            [System.IO.File]::Replace($staging, $DestPath, $replaceTmp)
            if (Test-Path -LiteralPath $replaceTmp) {
                Remove-Item -LiteralPath $replaceTmp -Force -ErrorAction SilentlyContinue
            }
        }
        else {
            Move-Item -LiteralPath $staging -Destination $DestPath -Force
        }
    }
    catch {
        if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Force -ErrorAction SilentlyContinue }
        throw
    }
}

$PackageRoot = $PSScriptRoot
if (-not $ManifestPath) { $ManifestPath = Join-Path $PackageRoot 'manifest.json' }
$manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $manifest.releaseAppAsar -or -not $manifest.releaseAppAsar.sha256) {
    throw "manifest.json 缺少 releaseAppAsar 校验信息。"
}

$SourceAsar = Join-Path $PackageRoot ($manifest.releaseAppAsar.relativePath -replace '/', '\')
$SourceSwDir = Join-Path $PackageRoot ($manifest.resources.solidworksMcp.sourceRelativeDir -replace '/', '\')
$hasExternal = ($null -ne $manifest.resources.externalResources) -and $manifest.resources.externalResources.present
$ExternalFiles = if ($hasExternal) { @($manifest.resources.externalResources.files) } else { @() }
$SourceExternalRoot = if ($hasExternal) {
    Join-Path $PackageRoot ($manifest.resources.externalResources.sourceRelativeDir -replace '/', '\')
} else { $null }

Write-Host '[1/6] 正在校验发布包完整性 (app.asar / solidworks-mcp / externalResources)...'
$expectedReleaseSha = $manifest.releaseAppAsar.sha256.ToLowerInvariant()
if ((Get-FileSha256Lower $SourceAsar) -ne $expectedReleaseSha) {
    throw "发布包 app.asar SHA-256 不匹配"
}
Verify-ExpectedFiles $SourceSwDir $manifest.resources.solidworksMcp.files 'solidworks-mcp'
if ($hasExternal) {
    Verify-ExpectedFiles $SourceExternalRoot $ExternalFiles 'externalResources'
}

Write-Host '[2/6] 正在定位本机 Maestro 1.0.4 安装目录...'
$resolved = Resolve-MaestroDirectory -ExplicitDir $MaestroDir -AllowNon104:$Force
$TargetDir = $resolved.Dir
$TargetExe = Join-Path $TargetDir 'Maestro.exe'
$ResourcesDir = Join-Path $TargetDir 'resources'
$TargetAsar = Join-Path $ResourcesDir 'app.asar'
$TargetSwDir = Join-Path $ResourcesDir 'solidworks-mcp'
$BackupPath = Join-Path $ResourcesDir $BackupName
$BackupMetaPath = "$BackupPath.meta.json"
$ExternalBackupDir = Join-Path $ResourcesDir $ExternalBackupDirName
$ExternalBackupManifest = Join-Path $ExternalBackupDir 'backup-manifest.json'

Write-Host '[3/6] 正在检查写入权限与 Maestro 进程状态...'
Assert-DirectoryWritable $ResourcesDir
Assert-MaestroStopped -MaestroExePath $TargetExe -TargetAsarPath $TargetAsar

Write-Host '[4/6] 正在备份 app.asar 与外置 resources 文件...'
$currentAsarSha = Get-FileSha256Lower $TargetAsar
$alreadyPatchedAsar = ($currentAsarSha -eq $expectedReleaseSha)
if (-not ($alreadyPatchedAsar -and -not $Force)) {
    if (-not (Test-Path -LiteralPath $BackupPath) -or ($Force -and -not $alreadyPatchedAsar)) {
        Copy-Item -LiteralPath $TargetAsar -Destination $BackupPath -Force
        $meta = [ordered]@{
            backedUpAt = (Get-Date).ToString('o')
            maestroDir = $TargetDir
            sourceAsarSha256 = $currentAsarSha
            sourceAsarSize = (Get-Item -LiteralPath $TargetAsar).Length
            matchesBaseline104Custom = ($currentAsarSha -eq $manifest.maestro.baselineAppAsarSha256.ToLowerInvariant())
            releaseAsarSha256 = $expectedReleaseSha
        }
        [System.IO.File]::WriteAllText($BackupMetaPath, (($meta | ConvertTo-Json -Depth 4) + "`n"), (New-Object System.Text.UTF8Encoding($false)))
    }
}

if ($hasExternal -and (-not (Test-Path -LiteralPath $ExternalBackupManifest -PathType Leaf) -or $Force)) {
    $null = New-Item -ItemType Directory -Path (Join-Path $ExternalBackupDir 'files') -Force
    $extBackupEntries = New-Object System.Collections.Generic.List[object]
    foreach ($entry in $ExternalFiles) {
        Assert-SafeRelPath $entry.path
        $relWin = ($entry.path -replace '/', '\')
        $targetFile = Join-Path $ResourcesDir $relWin
        if (Test-Path -LiteralPath $targetFile -PathType Leaf) {
            $backupFile = Join-Path (Join-Path $ExternalBackupDir 'files') $relWin
            $backupParent = Split-Path -Parent $backupFile
            if (-not (Test-Path -LiteralPath $backupParent)) { $null = New-Item -ItemType Directory -Path $backupParent -Force }
            Copy-Item -LiteralPath $targetFile -Destination $backupFile -Force
            $srcSha = Get-FileSha256Lower $targetFile
            $extBackupEntries.Add([ordered]@{
                path = $entry.path
                existedBefore = $true
                backupSha256 = $srcSha
                backupSize = (Get-Item -LiteralPath $targetFile).Length
            })
        }
        else {
            $extBackupEntries.Add([ordered]@{
                path = $entry.path
                existedBefore = $false
            })
        }
    }
    $extMeta = [ordered]@{
        schemaVersion = 1
        backedUpAt = (Get-Date).ToString('o')
        files = [object[]]$extBackupEntries
    }
    [System.IO.File]::WriteAllText($ExternalBackupManifest, (($extMeta | ConvertTo-Json -Depth 6) + "`n"), (New-Object System.Text.UTF8Encoding($false)))
}

Write-Host '[5/6] 正在原子部署 app.asar、solidworks-mcp 与外置 resources...'
if (-not $alreadyPatchedAsar -or $Force) {
    Atomic-CopyFile $SourceAsar $TargetAsar $expectedReleaseSha
}

$stagingSw = Join-Path $ResourcesDir "solidworks-mcp.staging.$PID"
$oldSw = Join-Path $ResourcesDir "solidworks-mcp.old.$PID"
if (Test-Path -LiteralPath $stagingSw) { Remove-Item -LiteralPath $stagingSw -Recurse -Force }
if (Test-Path -LiteralPath $oldSw) { Remove-Item -LiteralPath $oldSw -Recurse -Force }
try {
    Copy-Item -LiteralPath $SourceSwDir -Destination $stagingSw -Recurse -Force
    Verify-ExpectedFiles $stagingSw $manifest.resources.solidworksMcp.files 'solidworks-mcp'
    if (Test-Path -LiteralPath $TargetSwDir) { Move-Item -LiteralPath $TargetSwDir -Destination $oldSw -Force }
    Move-Item -LiteralPath $stagingSw -Destination $TargetSwDir -Force
    if (Test-Path -LiteralPath $oldSw) { Remove-Item -LiteralPath $oldSw -Recurse -Force -ErrorAction SilentlyContinue }
}
catch {
    if (-not (Test-Path -LiteralPath $TargetSwDir) -and (Test-Path -LiteralPath $oldSw)) {
        Move-Item -LiteralPath $oldSw -Destination $TargetSwDir -Force -ErrorAction SilentlyContinue
    }
    throw
}

if ($hasExternal) {
    foreach ($entry in $ExternalFiles) {
        $relWin = ($entry.path -replace '/', '\')
        Atomic-CopyFile (Join-Path $SourceExternalRoot $relWin) (Join-Path $ResourcesDir $relWin) $entry.sha256
    }
}

Copy-Item -LiteralPath $ManifestPath -Destination (Join-Path $ResourcesDir 'maestro-custom-manifest.json') -Force

Write-Host '[6/6] 正在复验已安装文件...'
if ((Get-FileSha256Lower $TargetAsar) -ne $expectedReleaseSha) {
    throw "安装后复验 app.asar 哈希失败"
}
Verify-ExpectedFiles $TargetSwDir $manifest.resources.solidworksMcp.files 'solidworks-mcp'
if ($hasExternal) {
    Verify-ExpectedFiles $ResourcesDir $ExternalFiles 'externalResources'
}

Write-Host "安装成功！目标目录: $TargetDir (externalResources=$($ExternalFiles.Count))"

if ($StartMaestro) {
    $oldNode = $env:ELECTRON_RUN_AS_NODE
    $oldUserData = $env:MAESTRO_USER_DATA
    try {
        Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
        Remove-Item Env:MAESTRO_USER_DATA -ErrorAction SilentlyContinue
        $proc = Start-Process -FilePath $TargetExe -WorkingDirectory $TargetDir -PassThru
        Write-Host "已启动 Maestro (PID: $($proc.Id))"
    }
    finally {
        if ($null -ne $oldNode) { $env:ELECTRON_RUN_AS_NODE = $oldNode }
        if ($null -ne $oldUserData) { $env:MAESTRO_USER_DATA = $oldUserData }
    }
}
