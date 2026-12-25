param(
    [string]$Email = $env:WARGAME_SUBMISSION_EMAIL,
    [string]$OutDir = "D:\Antigravity\wargame-eval-pages",
    [string]$Cname = "miaosuan.aitestunion.com",
    [string]$Message = "chore: update static portal & rankings"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

if (-not (Test-Path (Join-Path $OutDir ".git"))) {
    Write-Host "Cloning Zhoujie-SONG/miaosuan-cup into $OutDir ..."
    git clone https://github.com/Zhoujie-SONG/miaosuan-cup.git $OutDir
} else {
    Push-Location $OutDir
    git pull --ff-only origin main
    Pop-Location
}

Push-Location $RepoRoot
try {
    $argsList = @("scripts/build_static_site.py", "--out", $OutDir)
    if ($Email) { $argsList += @("--email", $Email) }
    if ($Cname) { $argsList += @("--cname", $Cname) }
    python @argsList
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

Push-Location $OutDir
try {
    git add -A
    git diff --cached --quiet
    if ($LASTEXITCODE -eq 0) {
        Write-Host "No changes to push."
        exit 0
    }
    git commit -m $Message
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    git push origin main
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $targetUrl = if ($Cname) { "https://$Cname/" } else { "https://zhoujie-song.github.io/miaosuan-cup/" }
    Write-Host "Deployed to $targetUrl"
} finally {
    Pop-Location
}
