<#
.SYNOPSIS
    一键将本地 wargame-eval 更新同步到 LAB 服务器 (/mnt/data2/szj/wargame-eval)。
.EXAMPLE
    .\scripts\deploy_lab.ps1                 # 快速同步代码与页面（跳过大体积视频，不重启服务）
    .\scripts\deploy_lab.ps1 -Restart        # 同步并重启 LAB 后端服务（改了 Python 代码时使用）
    .\scripts\deploy_lab.ps1 -IncludeMedia   # 同时同步 .mp4/.webp 等大媒体文件
#>
param(
    [switch]$Restart,
    [switch]$IncludeMedia,
    [string]$RemoteHost = "LAB",
    [string]$RemoteDir = "/mnt/data2/szj/wargame-eval"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Archive = "D:\Antigravity\wargame-sync.tar.gz"
Push-Location $RepoRoot
try {
    $excludes = @(
        "--exclude=.git",
        "--exclude=.pytest_cache",
        "--exclude=__pycache__",
        "--exclude=*.pyc",
        "--exclude=data/*.db*",
        "--exclude=data/*.sqlite*",
        "--exclude=datasets",
        "--exclude=official_resources"
    )
    if (-not $IncludeMedia) {
        $excludes += "--exclude=*.mp4"
    }

    Write-Host "[1/3] Packing files..." -ForegroundColor Cyan
    if (Test-Path $Archive) { Remove-Item $Archive -Force }
    & tar @excludes -czf $Archive app config start.py requirements.txt
    if ($LASTEXITCODE -ne 0) { throw "tar failed with exit code $LASTEXITCODE" }

    Write-Host "[2/3] Uploading and extracting to ${RemoteHost}:${RemoteDir} ..." -ForegroundColor Cyan
    & scp -o BatchMode=yes $Archive "${RemoteHost}:/mnt/data2/szj/.wargame-sync.tar.gz"
    if ($LASTEXITCODE -ne 0) { throw "scp failed with exit code $LASTEXITCODE" }
    & ssh -o BatchMode=yes $RemoteHost "tar -xzf /mnt/data2/szj/.wargame-sync.tar.gz -C $RemoteDir && rm -f /mnt/data2/szj/.wargame-sync.tar.gz"
    if ($LASTEXITCODE -ne 0) { throw "Remote extract failed with exit code $LASTEXITCODE" }

    if ($Restart) {
        Write-Host "[3/3] Restarting wargame-eval service on $RemoteHost ..." -ForegroundColor Cyan
        & ssh -o BatchMode=yes $RemoteHost "systemctl --user restart wargame-eval && sleep 1 && systemctl --user is-active wargame-eval"
        if ($LASTEXITCODE -ne 0) { throw "Service restart failed" }
    } else {
        Write-Host "[3/3] Static/frontend files synced (no restart needed). Use -Restart if Python backend changed." -ForegroundColor Green
    }

    Write-Host "Done! Visit http://172.18.40.33:8010/" -ForegroundColor Green
} finally {
    if (Test-Path $Archive) { Remove-Item $Archive -Force -ErrorAction SilentlyContinue }
    Pop-Location
}
