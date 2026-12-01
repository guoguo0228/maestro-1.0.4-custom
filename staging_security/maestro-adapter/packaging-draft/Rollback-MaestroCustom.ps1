#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$MaestroDir,
    [string]$BackupName = 'app.asar.before-sw-groupselect',
    [string]$ExternalBackupDirName = 'maestro-external-backup',
    [switch]$RemoveResources,
    [switch]$Force,
    [switch]$StartMaestro
)

$ErrorActionPreference = 'Stop'

function Get-FileSha256Lower([string]$Path) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        return ([System.BitConverter]::ToString($sha.ComputeHash($fs)) -replace '-', '').ToLowerInvariant()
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
        if ($u0 -ne 4 -or $jsonLen -le 2 -or $headerSize -lt $jsonLen) { throw "ASAR 文件头结构无效" }
        $jsonBytes = New-Object byte[] $jsonLen
        $readJson = 0
        while ($readJson -lt $jsonLen) {
            $n = $fs.Read($jsonBytes, $readJson, $jsonLen - $readJson)
            if ($n -le 0) { throw "读取 ASAR 目录 JSON 失败" }
            $readJson += $n
        }
        $tree = [System.Text.Encoding]::UTF8.GetString($jsonBytes) | ConvertFrom-Json
        $pkgNode = $tree.files.'package.json'
        $dataStart = [int64]8 + [int64]$headerSize
        $null = $fs.Seek($dataStart + [int64]$pkgNode.offset, [System.IO.SeekOrigin]::Begin)
        $pkgBytes = New-Object byte[] ([int]$pkgNode.size)
        $readPkg = 0
        while ($readPkg -lt [int]$pkgNode.size) {
            $n = $fs.Read($pkgBytes, $readPkg, [int]$pkgNode.size - $readPkg)
            if ($n -le 0) { throw "读取 package.json 失败" }
            $readPkg += $n
        }
        return ([System.Text.Encoding]::UTF8.GetString($pkgBytes) | ConvertFrom-Json)
    }
    finally {
        $fs.Dispose()
    }
}

function Resolve-MaestroDirectory([string]$ExplicitDir) {
    $candidates = New-Object System.Collections.Generic.List[string]
    if ($ExplicitDir) { $candidates.Add($ExplicitDir) }
    else {
        foreach ($p in @(
            (Join-Path $env:ProgramFiles 'Maestro 1.0.4'),
            (Join-Path $env:ProgramFiles 'Maestro'),
            (Join-Path $env:LOCALAPPDATA 'Programs\Maestro')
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
            if ($ExplicitDir -or ($pkg.name -eq 'maestro' -and $pkg.version -eq '1.0.4')) {
                return @{ Dir = (Resolve-Path -LiteralPath $dir).Path; Version = $pkg.version }
            }
        } catch {}
    }
    throw "未检测到可回滚的 Maestro 1.0.4 安装目录，请通过 -MaestroDir 显式指定。"
}

function Assert-MaestroStopped([string]$MaestroExePath, [string]$TargetAsarPath) {
    $procs = @(Get-Process -Name 'Maestro' -ErrorAction SilentlyContinue)
    foreach ($p in $procs) {
        $pPath = $null
        try { $pPath = $p.Path } catch {}
        if (-not $pPath -or ($pPath -ieq $MaestroExePath)) {
            throw "检测到 Maestro 仍在运行 (PID $($p.Id))，请先完全退出后再执行回滚。"
        }
    }
    $lockCheck = [System.IO.File]::Open($TargetAsarPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    $lockCheck.Dispose()
}

function Assert-DirectoryWritable([string]$DirPath) {
    $probe = Join-Path $DirPath ".maestro-rollback-probe.$PID.tmp"
    [System.IO.File]::WriteAllText($probe, 'ok')
    Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
}

function Assert-SafeRelPath([string]$RelPath) {
    if ([string]::IsNullOrWhiteSpace($RelPath) -or $RelPath -match '(^|[\\/])\.\.([\\/]|$)' -or [System.IO.Path]::IsPathRooted($RelPath)) {
        throw "非法相对路径: $RelPath"
    }
}

$resolved = Resolve-MaestroDirectory -ExplicitDir $MaestroDir
$TargetDir = $resolved.Dir
$TargetExe = Join-Path $TargetDir 'Maestro.exe'
$ResourcesDir = Join-Path $TargetDir 'resources'
$TargetAsar = Join-Path $ResourcesDir 'app.asar'
$BackupPath = Join-Path $ResourcesDir $BackupName
$BackupMetaPath = "$BackupPath.meta.json"
$ExternalBackupDir = Join-Path $ResourcesDir $ExternalBackupDirName
$ExternalBackupManifest = Join-Path $ExternalBackupDir 'backup-manifest.json'
$TargetSwDir = Join-Path $ResourcesDir 'solidworks-mcp'
$InstalledManifest = Join-Path $ResourcesDir 'maestro-custom-manifest.json'

if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) {
    throw "未找到回滚备份文件: $BackupPath"
}

Write-Host '[1/5] 正在检查权限与 Maestro 进程状态...'
Assert-DirectoryWritable $ResourcesDir
Assert-MaestroStopped -MaestroExePath $TargetExe -TargetAsarPath $TargetAsar

Write-Host '[2/5] 正在校验备份归档...'
$backupPkg = Read-AsarPackageJson $BackupPath
$backupSha = Get-FileSha256Lower $BackupPath
if (Test-Path -LiteralPath $BackupMetaPath -PathType Leaf) {
    $meta = Get-Content -LiteralPath $BackupMetaPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($meta.sourceAsarSha256 -and ($backupSha -ne $meta.sourceAsarSha256.ToLowerInvariant()) -and -not $Force) {
        throw "备份文件哈希与记录不一致"
    }
}

Write-Host '[3/5] 正在恢复 app.asar...'
if ((Get-FileSha256Lower $TargetAsar) -ne $backupSha) {
    $stagingAsar = Join-Path $ResourcesDir "app.asar.rollback.$PID.tmp"
    $replaceBackup = Join-Path $ResourcesDir "app.asar.rollback-prev.$PID.tmp"
    try {
        Copy-Item -LiteralPath $BackupPath -Destination $stagingAsar -Force
        if ((Get-FileSha256Lower $stagingAsar) -ne $backupSha) { throw "暂存回滚文件校验失败" }
        [System.IO.File]::Replace($stagingAsar, $TargetAsar, $replaceBackup)
        if (Test-Path -LiteralPath $replaceBackup) { Remove-Item -LiteralPath $replaceBackup -Force -ErrorAction SilentlyContinue }
    }
    catch {
        if (Test-Path -LiteralPath $stagingAsar) { Remove-Item -LiteralPath $stagingAsar -Force -ErrorAction SilentlyContinue }
        throw
    }
}
if ((Get-FileSha256Lower $TargetAsar) -ne $backupSha) { throw "回滚后 app.asar 哈希复验失败" }

Write-Host '[4/5] 正在恢复外置 resources 文件...'
if (Test-Path -LiteralPath $ExternalBackupManifest -PathType Leaf) {
    $extMeta = Get-Content -LiteralPath $ExternalBackupManifest -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($entry in @($extMeta.files)) {
        Assert-SafeRelPath $entry.path
        $relWin = ($entry.path -replace '/', '\')
        $targetFile = Join-Path $ResourcesDir $relWin
        if ($entry.existedBefore) {
            $backupFile = Join-Path (Join-Path $ExternalBackupDir 'files') $relWin
            if (-not (Test-Path -LiteralPath $backupFile -PathType Leaf)) {
                throw "缺少外置备份文件: $backupFile"
            }
            $expectedSha = $entry.backupSha256.ToLowerInvariant()
            if ((Get-FileSha256Lower $backupFile) -ne $expectedSha -and -not $Force) {
                throw "外置备份文件哈希不一致: $($entry.path)"
            }
            $stagingExt = "$targetFile.rollback.$PID.tmp"
            Copy-Item -LiteralPath $backupFile -Destination $stagingExt -Force
            if (Test-Path -LiteralPath $targetFile -PathType Leaf) {
                $repTmp = "$targetFile.rollback-prev.$PID.tmp"
                [System.IO.File]::Replace($stagingExt, $targetFile, $repTmp)
                if (Test-Path -LiteralPath $repTmp) { Remove-Item -LiteralPath $repTmp -Force -ErrorAction SilentlyContinue }
            }
            else {
                Move-Item -LiteralPath $stagingExt -Destination $targetFile -Force
            }
            if ((Get-FileSha256Lower $targetFile) -ne $expectedSha -and -not $Force) {
                throw "恢复后外置文件复验失败: $($entry.path)"
            }
        }
        else {
            if (Test-Path -LiteralPath $targetFile -PathType Leaf) {
                Remove-Item -LiteralPath $targetFile -Force -ErrorAction SilentlyContinue
            }
        }
    }
}

Write-Host '[5/5] 正在处理附加资源...'
if ($RemoveResources) {
    if (Test-Path -LiteralPath $TargetSwDir) { Remove-Item -LiteralPath $TargetSwDir -Recurse -Force }
    if (Test-Path -LiteralPath $InstalledManifest) { Remove-Item -LiteralPath $InstalledManifest -Force }
    if (Test-Path -LiteralPath $ExternalBackupDir) { Remove-Item -LiteralPath $ExternalBackupDir -Recurse -Force }
}

Write-Host "回滚成功！当前 app.asar SHA-256: $backupSha (version=$($backupPkg.version))"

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
