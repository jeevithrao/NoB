# Reuse the existing NoB local backend and database. No seeding or volume deletion.
$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$container = docker inspect footnotes_local_backend | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$container) { throw "Start the existing local backend first." }
$labels = $container[0].Config.Labels
$project = $labels.'com.docker.compose.project'
$workdir = $labels.'com.docker.compose.project.working_dir'
$files = $labels.'com.docker.compose.project.config_files'
if (!$project -or !$workdir -or !$files -or $labels.'com.docker.compose.service' -ne 'backend') { throw "Existing backend is not a recognised Compose backend." }
if (!$workdir.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "The running local backend belongs to a different project folder. Open that folder instead."
}
$override = Join-Path $root "compose.draft-preview.yml"
$composeArgs = @("compose", "--project-directory", $workdir, "-p", $project)
foreach ($file in ($files -split ',')) {
    if ($file -ne $override) { $composeArgs += @("-f", $file) }
}
$composeArgs += @("-f", $override, "up", "-d", "--build", "--no-deps", "backend")
docker @composeArgs
if ($LASTEXITCODE -ne 0) { throw "Backend failed to start. Existing database volumes were not removed." }
Write-Host "Local rehearsal enabled. Refresh the customer app after starting it with VITE_DRAFT_PREVIEW=true."
