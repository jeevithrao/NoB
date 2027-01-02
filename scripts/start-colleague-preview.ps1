# Run from the NoB-ui checkout. Only the disposable demo is written.
$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $root
function Run-Docker { & docker @args; if ($LASTEXITCODE -ne 0) { throw "Docker command failed. Your original database was not altered." } }
function Free-Port($port) {
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw "Port $port is already occupied. Stop the older colleague preview first." }
}
Free-Port 18001
Free-Port 5175
Invoke-RestMethod http://127.0.0.1:8000/health/ready | Out-Null
$source = "footnotes_local_backend"
Run-Docker inspect --format '{{.State.Running}}' $source | Out-Null
$project = "footnotes-colleague-" + (Get-Date -Format "yyyyMMddHHmmss")
$env:NOB_COLLEAGUE_DB_PASSWORD = (New-Guid).ToString("N") + (New-Guid).ToString("N")
$env:NOB_COLLEAGUE_SECRET = (New-Guid).ToString("N") + (New-Guid).ToString("N")
$env:NOB_COLLEAGUE_MEDIA_SECRET = (New-Guid).ToString("N") + (New-Guid).ToString("N")
$compose = @("compose", "-p", $project, "-f", (Join-Path $root "compose.colleague-preview.yml"))
$token = (New-Guid).ToString("N")
$remote = "/tmp/nob-colleague-$token.tar"
$local = Join-Path ([System.IO.Path]::GetTempPath()) "nob-colleague-$token.tar"
$env:NOB_COLLEAGUE_DIST = Join-Path ([System.IO.Path]::GetTempPath()) "nob-colleague-dist-$token"
$script = Get-Content -Raw (Join-Path $root "scripts/colleague_catalogue.py")
$created = $false
try {
    $script | & docker exec -i $source python - export $remote
    if ($LASTEXITCODE -ne 0) { throw "Catalogue export failed. Check that Basavanagudi is published and all audio is saved." }
    Run-Docker cp "${source}:$remote" $local
    $created = $true
    Run-Docker @compose up -d --build --wait
    $demo = (& docker @compose ps -q backend).Trim()
    if ($LASTEXITCODE -ne 0 -or !$demo) { throw "Demo backend not running." }
    Run-Docker cp $local "${demo}:$remote"
    $script | & docker exec -i $demo python - import $remote
    if ($LASTEXITCODE -ne 0) { throw "Demo import failed." }
    Run-Docker exec $demo rm -f $remote
    Invoke-RestMethod http://127.0.0.1:18001/health/ready | Out-Null
    Set-Location (Join-Path $root "frontend")
    $env:VITE_API_URL = "/api"
    $env:VITE_DRAFT_PREVIEW = "false"
    $env:VITE_GOOGLE_CLIENT_ID = ""
    npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw "Frontend dependency installation failed." }
    npm.cmd run build -- --outDir $env:NOB_COLLEAGUE_DIST
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
    Write-Host "Colleague preview is isolated. Open http://127.0.0.1:5175 first."
    Write-Host "Keep this window open. In a new window run cloudflared tunnel --url http://127.0.0.1:5175 --http-host-header localhost"
    Write-Host "Disposable Docker project: $project"
    npm.cmd exec -- vite preview --config vite.colleague-preview.config.js
} finally {
    & docker exec $source rm -f $remote | Out-Null
    Remove-Item $local -ErrorAction SilentlyContinue
    Remove-Item $env:NOB_COLLEAGUE_DIST -Recurse -Force -ErrorAction SilentlyContinue
    if ($created) {
        Set-Location $root
        Write-Host "Stopping only the disposable colleague preview project, $project."
        & docker @compose down --volumes
    }
}
