#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$MaestroDir,
    [string]$ManifestPath,
    [string]$BackupName = 'app.asar.before-sw-groupselect',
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
        $readHead = $fs.Read($head, 0, 16)
        if ($readHead -ne 16) {
            throw "ASAR 文件头过短: $AsarPath"
        }
        $u0 = [System.BitConverter]::ToUInt32($head, 0)
        $headerSize = [System.BitConverter]::ToUInt32($head, 4)
        $jsonLen = [System.BitConverter]::ToUInt32($head, 12)
        if ($u0 -ne 4 -or $jsonLen -le 2 -or $headerSize -lt $jsonLen) {
            throw "ASAR 文件头结构无效: $AsarPath"
        }
        $jsonBytes = New-Object byte[] $jsonLen
        $readJson = 0
        while ($readJson -lt $jsonLen) {
            $n = $fs.Read($jsonBytes, $readJson, $jsonLen - $readJson)
            if ($n -le 0) { throw "读取 ASAR 目录 JSON 失败: $AsarPath" }
            $readJson += $n
        }
        $tree = [System.Text.Encoding]::UTF8.GetString($jsonBytes) | ConvertFrom-Json
        $pkgNode = $tree.files.'package.json'
        if (-not $pkgNode -or -not $pkgNode.size -or ($null -eq $pkgNode.offset)) {
            throw "ASAR 内缺少 package.json: $AsarPath"
        }
        $dataStart = [int64]8 + [int64]$headerSize
        $pkgOffset = [int64]$pkgNode.offset
        $pkgSize = [int]$pkgNode.size
        $null = $fs.Seek($dataStart + $pkgOffset, [System.IO.SeekOrigin]::Begin)
        $pkgBytes = New-Object byte[] $pkgSize
        $readPkg = 0
        while ($readPkg -lt $pkgSize) {
            $n = $fs.Read($pkgBytes, $readPkg, $pkgSize - $readPkg)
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
            if ($p -and -not $candidates.Contains($p)) {
                $candidates.Add($p)
            }
        }
        $shortcutDirs = @(
            [Environment]::GetFolderPath('DesktopDirectory'),
            [Environment]::GetFolderPath('CommonDesktopDirectory'),
            (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
            (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
        )
        try {
            $wsh = New-Object -ComObject WScript.Shell
            foreach ($sdir in $shortcutDirs) {
                if ($sdir -and (Test-Path -LiteralPath $sdir)) {
                    Get-ChildItem -LiteralPath $sdir -Filter '*Maestro*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
                        try {
                            $target = $wsh.CreateShortcut($_.FullName).TargetPath
                            if ($target -and (Split-Path -Leaf $target) -ieq 'Maestro.exe') {
                                $dir = Split-Path -Parent $target
                                if (-not $candidates.Contains($dir)) {
                                    $candidates.Add($dir)
                                }
                            }
                        } catch {}
                    }
                }
            }
        } catch {}
    }

    $foundNon104 = @()
    foreach ($dir in $candidates) {
        if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { continue }
        $exe = Join-Path $dir 'Maestro.exe'
        $asar = Join-Path $dir 'resources\app.asar'
        if (-not (Test-Path -LiteralPath $exe) -or -not (Test-Path -LiteralPath $asar)) { continue }
        try {
            $pkg = Read-AsarPackageJson $asar
            if ($pkg.name -eq 'maestro' -and $pkg.version -eq '1.0.4') {
                return @{ Dir = (Resolve-Path -LiteralPath $dir).Path; Version = $pkg.version; Pkg = $pkg }
            }
            $foundNon104 += "$dir (version=$($pkg.version))"
            if ($ExplicitDir -and $AllowNon104) {
                return @{ Dir = (Resolve-Path -LiteralPath $dir).Path; Version = $pkg.version; Pkg = $pkg }
            }
        }
        catch {
            if ($ExplicitDir) {
                throw "无法解析指定目录的 Maestro app.asar ($asar): $($_.Exception.Message)"
            }
        }
    }

    if ($foundNon104.Count -gt 0) {
        throw "未找到 Maestro 1.0.4 安装目录。已检测到非 1.0.4 版本: $($foundNon104 -join '; ')。如确认要指定目录请传入 -MaestroDir（非 1.0.4 需额外加 -Force）。"
    }
    throw "未自动检测到 Maestro 1.0.4 安装目录，请通过 -MaestroDir 参数显式指定（例如 -MaestroDir 'C:\Program Files\Maestro 1.0.4'）。"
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
        throw "检测到 Maestro 仍在运行: $($running -join ', ')。请先完全退出 Maestro 所有窗口及后台进程后再执行安装。"
    }
    try {
        $lockCheck = [System.IO.File]::Open($TargetAsarPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
        $lockCheck.Dispose()
    }
    catch [System.UnauthorizedAccessException] {
        throw "无权写入或锁定目标文件 `"$TargetAsarPath`"。若安装目录位于 Program Files 下，请以管理员身份运行 PowerShell 后重试。"
    }
    catch [System.IO.IOException] {
        throw "目标文件 `"$TargetAsarPath`" 正被其他进程占用，请确认所有 Maestro / CLI 进程已完全退出后重试。详细信息: $($_.Exception.Message)"
    }
}

function Assert-DirectoryWritable([string]$DirPath) {
    $probe = Join-Path $DirPath ".maestro-write-probe.$PID.tmp"
    try {
        [System.IO.File]::WriteAllText($probe, 'ok')
        Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
    }
    catch {
        throw "没有写入权限: `"$DirPath`"。请右键点击 PowerShell 并选择「以管理员身份运行」后重试。详细信息: $($_.Exception.Message)"
    }
}

function Verify-SwFiles([string]$RootDir, $ExpectedFiles) {
    foreach ($entry in $ExpectedFiles) {
        $relWin = ($entry.path -replace '/', '\')
        $fullPath = Join-Path $RootDir $relWin
        if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
            throw "缺少 solidworks-mcp 文件: $fullPath"
        }
        $item = Get-Item -LiteralPath $fullPath
        if ($item.Length -ne [int64]$entry.size) {
            throw "solidworks-mcp 文件大小不匹配 ($($entry.path)): 实际 $($item.Length) != 预期 $($entry.size)"
        }
        $sha = Get-FileSha256Lower $fullPath
        if ($sha -ne $entry.sha256.ToLowerInvariant()) {
            throw "solidworks-mcp 文件 SHA-256 不匹配 ($($entry.path)): 实际 $sha != 预期 $($entry.sha256)"
        }
    }
}

$PackageRoot = $PSScriptRoot
if (-not $ManifestPath) {
    $ManifestPath = Join-Path $PackageRoot 'manifest.json'
}
if (-not (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) {
    throw "未找到发布清单文件: $ManifestPath"
}
$manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $manifest.releaseAppAsar -or -not $manifest.releaseAppAsar.sha256) {
    throw "发布清单 manifest.json 缺少 releaseAppAsar 校验信息，请先完成构建并生成 manifest.json。"
}
if (-not $manifest.resources -or -not $manifest.resources.solidworksMcp -or -not $manifest.resources.solidworksMcp.present) {
    throw "发布清单 manifest.json 缺少 solidworks-mcp 资源清单信息。"
}

$SourceAsar = Join-Path $PackageRoot ($manifest.releaseAppAsar.relativePath -replace '/', '\')
$SourceSwDir = Join-Path $PackageRoot ($manifest.resources.solidworksMcp.sourceRelativeDir -replace '/', '\')
if (-not (Test-Path -LiteralPath $SourceAsar -PathType Leaf)) {
    throw "未找到待部署 app.asar: $SourceAsar"
}
if (-not (Test-Path -LiteralPath $SourceSwDir -PathType Container)) {
    throw "未找到待部署 solidworks-mcp 目录: $SourceSwDir"
}

Write-Host '[1/6] 正在校验发布包完整性...'
$expectedReleaseSha = $manifest.releaseAppAsar.sha256.ToLowerInvariant()
$expectedReleaseSize = [int64]$manifest.releaseAppAsar.size
$sourceAsarItem = Get-Item -LiteralPath $SourceAsar
if ($sourceAsarItem.Length -ne $expectedReleaseSize) {
    throw "发布包 app.asar 大小不匹配: $($sourceAsarItem.Length) != $expectedReleaseSize"
}
$sourceAsarSha = Get-FileSha256Lower $SourceAsar
if ($sourceAsarSha -ne $expectedReleaseSha) {
    throw "发布包 app.asar SHA-256 不匹配: $sourceAsarSha != $expectedReleaseSha"
}
Verify-SwFiles $SourceSwDir $manifest.resources.solidworksMcp.files
Write-Host "      发布包校验通过 (app.asar=$sourceAsarSha, solidworks-mcp=$($manifest.resources.solidworksMcp.fileCount) 个文件)"

Write-Host '[2/6] 正在定位本机 Maestro 1.0.4 安装目录...'
$resolved = Resolve-MaestroDirectory -ExplicitDir $MaestroDir -AllowNon104:$Force
$TargetDir = $resolved.Dir
$TargetExe = Join-Path $TargetDir 'Maestro.exe'
$ResourcesDir = Join-Path $TargetDir 'resources'
$TargetAsar = Join-Path $ResourcesDir 'app.asar'
$TargetUnpacked = Join-Path $ResourcesDir 'app.asar.unpacked'
$TargetSwDir = Join-Path $ResourcesDir 'solidworks-mcp'
$BackupPath = Join-Path $ResourcesDir $BackupName
$BackupMetaPath = "$BackupPath.meta.json"
Write-Host "      已定位安装目录: $TargetDir (version=$($resolved.Version))"

if (-not (Test-Path -LiteralPath $TargetUnpacked -PathType Container)) {
    Write-Warning "未检测到 app.asar.unpacked 目录 ($TargetUnpacked)，请确认该安装目录完整。"
}

Write-Host '[3/6] 正在检查写入权限与 Maestro 进程状态...'
Assert-DirectoryWritable $ResourcesDir
Assert-MaestroStopped -MaestroExePath $TargetExe -TargetAsarPath $TargetAsar

Write-Host '[4/6] 正在校验现网 app.asar 并创建备份...'
$currentAsarItem = Get-Item -LiteralPath $TargetAsar
$currentAsarSha = Get-FileSha256Lower $TargetAsar
$alreadyPatchedAsar = ($currentAsarSha -eq $expectedReleaseSha)

if ($alreadyPatchedAsar -and -not $Force) {
    Write-Host "      当前 app.asar 已是目标定制版本 ($currentAsarSha)，保留现有备份。"
}
else {
    if (-not (Test-Path -LiteralPath $BackupPath) -or ($Force -and -not $alreadyPatchedAsar)) {
        Copy-Item -LiteralPath $TargetAsar -Destination $BackupPath -Force
        $backupSha = Get-FileSha256Lower $BackupPath
        if ($backupSha -ne $currentAsarSha) {
            throw "备份文件校验失败: $backupSha != $currentAsarSha"
        }
        $meta = [ordered]@{
            backedUpAt = (Get-Date).ToString('o')
            maestroDir = $TargetDir
            sourceAsarSha256 = $currentAsarSha
            sourceAsarSize = $currentAsarItem.Length
            matchesBaseline104Custom = ($currentAsarSha -eq $manifest.maestro.baselineAppAsarSha256.ToLowerInvariant())
            releaseAsarSha256 = $expectedReleaseSha
        }
        $metaJson = $meta | ConvertTo-Json -Depth 4
        [System.IO.File]::WriteAllText($BackupMetaPath, $metaJson + "`n", (New-Object System.Text.UTF8Encoding($false)))
        Write-Host "      已备份原 app.asar -> $BackupPath ($currentAsarSha)"
    }
    else {
        Write-Host "      检测到已有备份 $BackupPath，跳过覆盖备份以保留初始版本。"
    }
}

Write-Host '[5/6] 正在原子替换 app.asar 与部署 solidworks-mcp...'
if (-not $alreadyPatchedAsar -or $Force) {
    $stagingAsar = Join-Path $ResourcesDir "app.asar.staging.$PID.tmp"
    $replaceBackup = Join-Path $ResourcesDir "app.asar.replace-tmp.$PID"
    try {
        Copy-Item -LiteralPath $SourceAsar -Destination $stagingAsar -Force
        $stagingSha = Get-FileSha256Lower $stagingAsar
        if ($stagingSha -ne $expectedReleaseSha) {
            throw "暂存 app.asar 校验失败: $stagingSha != $expectedReleaseSha"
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
        throw "替换 app.asar 失败: $($_.Exception.Message)"
    }
}

$stagingSw = Join-Path $ResourcesDir "solidworks-mcp.staging.$PID"
$oldSw = Join-Path $ResourcesDir "solidworks-mcp.old.$PID"
if (Test-Path -LiteralPath $stagingSw) { Remove-Item -LiteralPath $stagingSw -Recurse -Force }
if (Test-Path -LiteralPath $oldSw) { Remove-Item -LiteralPath $oldSw -Recurse -Force }
try {
    Copy-Item -LiteralPath $SourceSwDir -Destination $stagingSw -Recurse -Force
    Verify-SwFiles $stagingSw $manifest.resources.solidworksMcp.files
    if (Test-Path -LiteralPath $TargetSwDir) {
        Move-Item -LiteralPath $TargetSwDir -Destination $oldSw -Force
    }
    Move-Item -LiteralPath $stagingSw -Destination $TargetSwDir -Force
    if (Test-Path -LiteralPath $oldSw) {
        Remove-Item -LiteralPath $oldSw -Recurse -Force -ErrorAction SilentlyContinue
    }
}
catch {
    if (-not (Test-Path -LiteralPath $TargetSwDir) -and (Test-Path -LiteralPath $oldSw)) {
        Move-Item -LiteralPath $oldSw -Destination $TargetSwDir -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $stagingSw) {
        Remove-Item -LiteralPath $stagingSw -Recurse -Force -ErrorAction SilentlyContinue
    }
    throw "部署 solidworks-mcp 失败: $($_.Exception.Message)"
}

Copy-Item -LiteralPath $ManifestPath -Destination (Join-Path $ResourcesDir 'maestro-custom-manifest.json') -Force

Write-Host '[6/6] 正在复验已安装文件...'
$installedAsarSha = Get-FileSha256Lower $TargetAsar
if ($installedAsarSha -ne $expectedReleaseSha) {
    throw "安装后复验 app.asar 哈希失败: $installedAsarSha != $expectedReleaseSha"
}
Verify-SwFiles $TargetSwDir $manifest.resources.solidworksMcp.files

Write-Host "安装成功！目标目录: $TargetDir"
Write-Host "  app.asar SHA-256 : $installedAsarSha"
Write-Host "  solidworks-mcp   : $TargetSwDir ($($manifest.resources.solidworksMcp.fileCount) 个文件已校验)"
Write-Host "  原文件备份       : $BackupPath"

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
