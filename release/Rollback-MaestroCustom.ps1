#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$MaestroDir,
    [string]$BackupName = 'app.asar.before-sw-groupselect',
    [switch]$RemoveResources,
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
            if ($n -le 0) { throw "读取 ASAR 目录 JSON 失败" }
            $readJson += $n
        }
        $tree = [System.Text.Encoding]::UTF8.GetString($jsonBytes) | ConvertFrom-Json
        $pkgNode = $tree.files.'package.json'
        if (-not $pkgNode) { throw "ASAR 内缺少 package.json" }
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
            if ($ExplicitDir -or ($pkg.name -eq 'maestro' -and $pkg.version -eq '1.0.4')) {
                return @{ Dir = (Resolve-Path -LiteralPath $dir).Path; Version = $pkg.version }
            }
        } catch {}
    }
    throw "未检测到可回滚的 Maestro 1.0.4 安装目录，请通过 -MaestroDir 显式指定。"
}

function Assert-MaestroStopped([string]$MaestroExePath, [string]$TargetAsarPath) {
    $running = @()
    $procs = @(Get-Process -Name 'Maestro' -ErrorAction SilentlyContinue)
    foreach ($p in $procs) {
        $pPath = $null
        try { $pPath = $p.Path } catch {}
        if (-not $pPath -or ($pPath -ieq $MaestroExePath)) {
            $running += "PID $($p.Id)" + $(if ($pPath) { " ($pPath)" } else { ' (路径受权限限制不可见)' })
        }
    }
    if ($running.Count -gt 0) {
        throw "检测到 Maestro 仍在运行: $($running -join ', ')。请先完全退出 Maestro 后再执行回滚。"
    }
    try {
        $lockCheck = [System.IO.File]::Open($TargetAsarPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
        $lockCheck.Dispose()
    }
    catch [System.UnauthorizedAccessException] {
        throw "无权写入 `"$TargetAsarPath`"。若目录位于 Program Files 下，请以管理员身份运行 PowerShell 后重试。"
    }
    catch [System.IO.IOException] {
        throw "目标文件 `"$TargetAsarPath`" 正被占用，请关闭所有 Maestro 相关进程后重试。"
    }
}

function Assert-DirectoryWritable([string]$DirPath) {
    $probe = Join-Path $DirPath ".maestro-rollback-probe.$PID.tmp"
    try {
        [System.IO.File]::WriteAllText($probe, 'ok')
        Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
    }
    catch {
        throw "没有写入权限: `"$DirPath`"。请以管理员身份运行 PowerShell 后重试。"
    }
}

$resolved = Resolve-MaestroDirectory -ExplicitDir $MaestroDir
$TargetDir = $resolved.Dir
$TargetExe = Join-Path $TargetDir 'Maestro.exe'
$ResourcesDir = Join-Path $TargetDir 'resources'
$TargetAsar = Join-Path $ResourcesDir 'app.asar'
$BackupPath = Join-Path $ResourcesDir $BackupName
$BackupMetaPath = "$BackupPath.meta.json"
$TargetSwDir = Join-Path $ResourcesDir 'solidworks-mcp'
$InstalledManifest = Join-Path $ResourcesDir 'maestro-custom-manifest.json'

if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) {
    throw "未找到回滚备份文件: $BackupPath"
}

Write-Host '[1/4] 正在检查权限与 Maestro 进程状态...'
Assert-DirectoryWritable $ResourcesDir
Assert-MaestroStopped -MaestroExePath $TargetExe -TargetAsarPath $TargetAsar

Write-Host '[2/4] 正在校验备份归档...'
$backupPkg = Read-AsarPackageJson $BackupPath
$backupSha = Get-FileSha256Lower $BackupPath
if (Test-Path -LiteralPath $BackupMetaPath -PathType Leaf) {
    $meta = Get-Content -LiteralPath $BackupMetaPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($meta.sourceAsarSha256 -and ($backupSha -ne $meta.sourceAsarSha256.ToLowerInvariant()) -and -not $Force) {
        throw "备份文件哈希与记录不一致: 实际 $backupSha != 记录 $($meta.sourceAsarSha256)（若确认强制恢复请加 -Force）"
    }
}
Write-Host "      备份有效: $BackupPath (version=$($backupPkg.version), sha256=$backupSha)"

Write-Host '[3/4] 正在恢复 app.asar...'
$currentSha = Get-FileSha256Lower $TargetAsar
if ($currentSha -eq $backupSha) {
    Write-Host "      当前 app.asar 已与备份一致 ($currentSha)，无需覆写。"
}
else {
    $stagingAsar = Join-Path $ResourcesDir "app.asar.rollback.$PID.tmp"
    $replaceBackup = Join-Path $ResourcesDir "app.asar.rollback-prev.$PID.tmp"
    try {
        Copy-Item -LiteralPath $BackupPath -Destination $stagingAsar -Force
        $stagingSha = Get-FileSha256Lower $stagingAsar
        if ($stagingSha -ne $backupSha) {
            throw "暂存回滚文件校验失败: $stagingSha != $backupSha"
        }
        [System.IO.File]::Replace($stagingAsar, $TargetAsar, $replaceBackup)
        if (Test-Path -LiteralPath $replaceBackup) {
            Remove-Item -LiteralPath $replaceBackup -Force -ErrorAction SilentlyContinue
        }
    }
    catch {
        if (Test-Path -LiteralPath $stagingAsar) {
            Remove-Item -LiteralPath $stagingAsar -Force -ErrorAction SilentlyContinue
        }
        throw "恢复 app.asar 失败: $($_.Exception.Message)"
    }
}

$restoredSha = Get-FileSha256Lower $TargetAsar
if ($restoredSha -ne $backupSha) {
    throw "回滚后哈希复验失败: $restoredSha != $backupSha"
}

Write-Host '[4/4] 正在处理附加资源...'
if ($RemoveResources) {
    if (Test-Path -LiteralPath $TargetSwDir) {
        Remove-Item -LiteralPath $TargetSwDir -Recurse -Force
        Write-Host "      已清理: $TargetSwDir"
    }
    if (Test-Path -LiteralPath $InstalledManifest) {
        Remove-Item -LiteralPath $InstalledManifest -Force
        Write-Host "      已清理: $InstalledManifest"
    }
}
else {
    if (Test-Path -LiteralPath $TargetSwDir) {
        Write-Host "      已保留新增资源目录: $TargetSwDir（如需一并移除请附加 -RemoveResources）"
    }
}

Write-Host "回滚成功！当前 app.asar SHA-256: $restoredSha"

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
