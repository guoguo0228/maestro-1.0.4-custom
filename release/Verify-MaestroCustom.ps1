#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$MaestroDir,
    [string]$ManifestPath,
    [string]$BackupName = 'app.asar.before-sw-groupselect',
    [switch]$Json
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
    throw "未检测到可校验的 Maestro 1.0.4 安装目录，请传入 -MaestroDir。"
}

$resolved = Resolve-MaestroDirectory -ExplicitDir $MaestroDir
$TargetDir = $resolved.Dir
$ResourcesDir = Join-Path $TargetDir 'resources'
$TargetAsar = Join-Path $ResourcesDir 'app.asar'
$TargetUnpacked = Join-Path $ResourcesDir 'app.asar.unpacked'
$TargetSwDir = Join-Path $ResourcesDir 'solidworks-mcp'
$BackupPath = Join-Path $ResourcesDir $BackupName

if (-not $ManifestPath) {
    $localManifest = Join-Path $PSScriptRoot 'manifest.json'
    $installedManifest = Join-Path $ResourcesDir 'maestro-custom-manifest.json'
    if (Test-Path -LiteralPath $localManifest -PathType Leaf) { $ManifestPath = $localManifest }
    elseif (Test-Path -LiteralPath $installedManifest -PathType Leaf) { $ManifestPath = $installedManifest }
    else { throw "未找到 manifest.json（既不在发布目录也不在 $ResourcesDir）" }
}
$manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $manifest.releaseAppAsar -or -not $manifest.releaseAppAsar.sha256) {
    throw "manifest.json 缺少 releaseAppAsar 校验信息。"
}

$errors = New-Object System.Collections.Generic.List[string]
$actualAsarItem = Get-Item -LiteralPath $TargetAsar
$actualAsarSha = Get-FileSha256Lower $TargetAsar
$expectedAsarSha = $manifest.releaseAppAsar.sha256.ToLowerInvariant()
$expectedAsarSize = [int64]$manifest.releaseAppAsar.size

if ($actualAsarItem.Length -ne $expectedAsarSize) {
    $errors.Add("app.asar 大小不匹配: 实际 $($actualAsarItem.Length) != 预期 $expectedAsarSize")
}
if ($actualAsarSha -ne $expectedAsarSha) {
    $errors.Add("app.asar SHA-256 不匹配: 实际 $actualAsarSha != 预期 $expectedAsarSha")
}
if (-not (Test-Path -LiteralPath $TargetUnpacked -PathType Container)) {
    $errors.Add("缺少 app.asar.unpacked 目录: $TargetUnpacked")
}

$swVerifiedCount = 0
$swMissing = New-Object System.Collections.Generic.List[string]
$swMismatched = New-Object System.Collections.Generic.List[string]
if (-not (Test-Path -LiteralPath $TargetSwDir -PathType Container)) {
    $errors.Add("缺少 solidworks-mcp 目录: $TargetSwDir")
}
else {
    foreach ($entry in $manifest.resources.solidworksMcp.files) {
        $fullPath = Join-Path $TargetSwDir ($entry.path -replace '/', '\')
        if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
            $swMissing.Add($entry.path)
            continue
        }
        $item = Get-Item -LiteralPath $fullPath
        $sha = Get-FileSha256Lower $fullPath
        if ($item.Length -ne [int64]$entry.size -or $sha -ne $entry.sha256.ToLowerInvariant()) {
            $swMismatched.Add($entry.path)
            continue
        }
        $swVerifiedCount++
    }
    if ($swMissing.Count -gt 0) { $errors.Add("solidworks-mcp 缺少文件 ($($swMissing.Count)): $($swMissing -join ', ')") }
    if ($swMismatched.Count -gt 0) { $errors.Add("solidworks-mcp 哈希或大小不匹配 ($($swMismatched.Count)): $($swMismatched -join ', ')") }
}

$result = [ordered]@{
    ok = ($errors.Count -eq 0)
    maestroDir = $TargetDir
    maestroVersion = $resolved.Version
    manifestPath = $ManifestPath
    appAsar = [ordered]@{
        path = $TargetAsar
        size = $actualAsarItem.Length
        sha256 = $actualAsarSha
        expectedSha256 = $expectedAsarSha
        match = ($actualAsarSha -eq $expectedAsarSha -and $actualAsarItem.Length -eq $expectedAsarSize)
    }
    solidworksMcp = [ordered]@{
        dir = $TargetSwDir
        expectedFiles = [int]$manifest.resources.solidworksMcp.fileCount
        verifiedFiles = $swVerifiedCount
        missing = @($swMissing)
        mismatched = @($swMismatched)
    }
    backupPresent = (Test-Path -LiteralPath $BackupPath -PathType Leaf)
    errors = @($errors)
}

if ($Json) {
    $result | ConvertTo-Json -Depth 6
}
else {
    if ($result.ok) {
        Write-Host "校验通过：$TargetDir"
        Write-Host "  app.asar       : $actualAsarSha"
        Write-Host "  solidworks-mcp : $swVerifiedCount / $($manifest.resources.solidworksMcp.fileCount) 个文件匹配"
        Write-Host "  备份存在       : $($result.backupPresent)"
    }
    else {
        Write-Host "校验失败：$TargetDir" -ForegroundColor Red
        foreach ($e in $errors) { Write-Host "  - $e" -ForegroundColor Red }
    }
}

if (-not $result.ok) { exit 1 }
