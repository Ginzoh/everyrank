<#
.SYNOPSIS
    Run checks, commit all changes, and push EveryRank to GitHub.

.EXAMPLE
    .\push.ps1 "Add smart portrait framing and guidelines"
    .\push.ps1 "Update README" -SkipChecks
    .\push.ps1 "Release audio tweaks" -Deploy "root@your-vps-ip"
#>
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Message,

    [switch]$SkipChecks,

    [string]$Deploy = ""
)

$ErrorActionPreference = "Stop"

function Invoke-Step([string]$Label, [scriptblock]$Action) {
    Write-Host "`n==> $Label" -ForegroundColor Cyan
    & $Action
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FAILED: $Label (exit code $LASTEXITCODE)" -ForegroundColor Red
        exit $LASTEXITCODE
    }
}

Push-Location $PSScriptRoot
try {
    if (-not $SkipChecks) {
        Invoke-Step "TypeScript check (yarn tsc --noEmit)" { yarn tsc --noEmit }
        Invoke-Step "ESLint (yarn lint)" { yarn lint }
        Invoke-Step "Unit tests (yarn test)" { yarn test }
    }

    Invoke-Step "Stage changes (git add -A)" { git add -A }

    git diff --cached --quiet
    if ($LASTEXITCODE -eq 0) {
        Write-Host "`nNothing to commit (working tree clean)." -ForegroundColor Yellow
    } else {
        Invoke-Step "Commit changes" { git commit -m $Message }
    }

    Invoke-Step "Push to origin" { git push }

    if ($Deploy) {
        Invoke-Step "Deploy on VPS ($Deploy)" {
            ssh $Deploy "cd /opt/everyrank && git pull && docker compose --profile caddy up -d --build"
        }
    }

    Write-Host "`nAll done!" -ForegroundColor Green
} finally {
    Pop-Location
}
