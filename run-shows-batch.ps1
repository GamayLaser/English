$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$taskRoot = Join-Path $PSScriptRoot 'local-media/shows-batch-20261204'
$releaseFile = Join-Path $taskRoot 'acceptance-summary.json'
if (Test-Path -LiteralPath $releaseFile) {
    $release = Get-Content -LiteralPath $releaseFile -Raw | ConvertFrom-Json
    if ($release.written -and $release.files.Count -eq 17 -and $release.errors.Count -eq 0) {
        Write-Host 'This batch is finalized. No processing was restarted.'
        exit 0
    }
}
$pythonExe = (Get-Command python.exe).Source
function Start-BatchTask($name, $script, $arguments) {
    $pidFile = Join-Path $taskRoot "$name.pid"
    if (Test-Path -LiteralPath $pidFile) {
        $taskPid = [int](Get-Content -LiteralPath $pidFile)
        $existing = Get-CimInstance Win32_Process -Filter "ProcessId = $taskPid" -ErrorAction SilentlyContinue
        if ($existing -and $existing.CommandLine -like "*$script*") {
            Write-Host "$name is already running ($taskPid)."
            return
        }
    }
    $launchArguments = @('-u', $script)
    if ($arguments) { $launchArguments += $arguments }
    $process = Start-Process -FilePath $pythonExe -ArgumentList $launchArguments -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskRoot "$name-auto.log") -RedirectStandardError (Join-Path $taskRoot "$name-auto.err") -PassThru
    try { $process.PriorityClass = 'Normal' } catch { }
    $process.Id | Set-Content -LiteralPath $pidFile
    Write-Host "Started $name ($($process.Id))."
}
if (-not (Test-Path -LiteralPath (Join-Path $taskRoot 'manifest.json'))) {
    throw 'Missing manifest. Ask Codex to prepare the batch before running.'
}
Start-BatchTask 'encode' 'scripts/pipeline/ingest-shows-batch.py' @('encode')
Start-BatchTask 'align' 'scripts/pipeline/show_alignment.py' @('--workers', '4', '--threads', '3')
Start-BatchTask 'upload' 'scripts/pipeline/upload-shows-batch.py' @('--wait-for-encoding', '--retry-network')
Start-BatchTask 'status' 'scripts/pipeline/status-shows-batch.py' @('--watch')
Write-Host 'Batch is running. Read local-media/shows-batch-20261204/status.json or the TXT status file.'
Write-Host 'Keep this computer powered on and connected. Publishing is held for the final review.'
