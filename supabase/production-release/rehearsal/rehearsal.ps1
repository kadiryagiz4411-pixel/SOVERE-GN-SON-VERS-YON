# Runs ONE step of the Production-clone rehearsal against $env:REHEARSAL_DB_URL, after refusing any target that is not
# exactly the clone. It does not create, delete or configure any Supabase project, and it never touches Vercel, Paddle,
# DNS or OAuth. Read the RUNBOOK first: supabase/production-release/rehearsal/RUNBOOK.md
#
#   $env:REHEARSAL_DB_URL = '<clone connection string>'      # set in YOUR shell; never paste it into a chat or a file
#   .\supabase\production-release\rehearsal\rehearsal.ps1 -Step Validate -CloneRef <20-char clone ref>
#
# Steps, in order (read-only unless marked WRITE):
#   Validate            no connection. Checks the URL against the clone ref and refuses Production / Sandbox.
#   Identity            connects read-only, prints database / role / server version / extensions.
#   ClonePreflight      read-only. clone-preflight.sql   -> clone-preflight.txt
#   BaselineRequirements, S3Diagnostics, AppSumoInventory, Preflight   read-only existing scripts
#   MarkClone   WRITE   writes the sov_rehearsal.clone_marker row (clone only; needs -ConfirmWrite <ref>)
#   Bundle      WRITE   write-guard.sql + production-bundle.sql in ONE transaction (needs -ConfirmWrite <ref>)
#   Postcheck           read-only. postcheck.sql -> postcheck.txt; exit 1 when any row is not true
#   H2          WRITE   write-guard.sql + the H2 file in one transaction (needs a clean Postcheck first)
#   PostcheckH2         read-only. postcheck-h2.sql -> postcheck-h2.txt
#   Reconcile           read-only. credit-reconciliation.sql -> credit-reconciliation.txt (never adjusts a balance)
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('Validate', 'Identity', 'ClonePreflight', 'BaselineRequirements', 'S3Diagnostics', 'AppSumoInventory', 'Preflight',
                 'MarkClone', 'Bundle', 'Postcheck', 'H2', 'PostcheckH2', 'Reconcile')]
    [string]$Step,
    [Parameter(Mandatory)][string]$CloneRef,
    [string]$ConfirmWrite = '',
    [string]$OutDir = ''
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = (Resolve-Path (Join-Path $here '..\..\..')).Path
. (Join-Path $here 'rehearsal-guard.ps1')

$url = $env:REHEARSAL_DB_URL
if ([string]::IsNullOrWhiteSpace($url)) { throw 'Set $env:REHEARSAL_DB_URL to the clone connection string in this shell first.' }

$check = Test-RehearsalTarget -Url $url -CloneRef $CloneRef
if (-not $check.Ok) {
    Write-Host 'REFUSED. This is not the rehearsal clone:' -ForegroundColor Red
    $check.Reasons | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    exit 2
}
$t = $check.Target
Write-Host ("Target OK: host={0} port={1} user={2} database={3} cloneRef={4}" -f $t.Host, $t.Port, $t.User, $t.Database, $CloneRef) -ForegroundColor Green
if ($t.Query -notmatch 'sslmode=(require|verify)') { Write-Host 'Note: the URL has no sslmode=require. Supabase accepts SSL; add ?sslmode=require.' -ForegroundColor Yellow }
if ($Step -eq 'Validate') { Write-Host 'Validate only: no connection was made.'; exit 0 }


if (-not $OutDir) { $OutDir = Join-Path (Get-Location) ("rehearsal-output\{0}" -f $CloneRef) }
New-Item -ItemType Directory -Force $OutDir | Out-Null
$rel = Join-Path $repo 'supabase\production-release'
$kit = $here
$writeSteps = @('MarkClone', 'Bundle', 'H2')

function Invoke-Psql {
    param([string[]]$Files, [string]$Out, [string[]]$Extra = @(), [switch]$SingleTransaction)
    $argv = @($url, '-X', '-v', 'ON_ERROR_STOP=1', '-v', "clone_ref=$CloneRef")
    if ($SingleTransaction) { $argv += '--single-transaction' }
    foreach ($f in $Files) { $argv += @('-f', $f) }
    $argv += $Extra
    # Windows PowerShell 5.1 turns native stderr (psql NOTICE / error text) into terminating errors under 'Stop'.
    $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try {
        if ($Out) { & psql @argv 2>&1 | Tee-Object -FilePath (Join-Path $OutDir $Out) } else { & psql @argv }
        $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $prev }
    if ($code -ne 0) { throw "psql failed with exit code $code (step $Step). Nothing after this point was run." }
}

if ($writeSteps -contains $Step) {
    if ($ConfirmWrite -ne $CloneRef) { Write-Host "REFUSED. $Step WRITES to the database. Re-run with -ConfirmWrite $CloneRef after reading the RUNBOOK." -ForegroundColor Red; exit 3 }
    if ($Step -ne 'MarkClone') {
        $pre = Join-Path $OutDir 'clone-preflight.txt'
        if (-not (Test-Path $pre) -or ((Get-Date) - (Get-Item $pre).LastWriteTime).TotalHours -gt 24) {
            Write-Host 'REFUSED. Run -Step ClonePreflight (and read it) within the last 24 hours before a write step.' -ForegroundColor Red; exit 3
        }
    }
    if ($Step -eq 'H2') {
        $bad = Test-PostcheckOutput -Path (Join-Path $OutDir 'postcheck.txt')
        if ($bad -ne 0) { Write-Host 'REFUSED. H2 runs only after a postcheck.sql output with every row true (run -Step Postcheck).' -ForegroundColor Red; exit 3 }
    }
}

if (-not (Get-Command psql -ErrorAction SilentlyContinue)) { throw 'psql is not installed or not on PATH (PostgreSQL client tools 17 are required).' }
switch ($Step) {
    'Identity' {
        Invoke-Psql -Files @() -Out 'identity.txt' -Extra @('-c', "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY; SELECT current_database() AS database, current_user AS role, current_setting('server_version') AS server_version, current_setting('transaction_read_only') AS read_only, (SELECT count(*) FROM auth.users) AS auth_users, (SELECT count(*) FROM public.profiles) AS profiles, (SELECT string_agg(extname || ' ' || extversion, ', ' ORDER BY extname) FROM pg_extension) AS extensions, (to_regclass('sov_rehearsal.clone_marker') IS NOT NULL) AS has_clone_marker;")
    }
    'ClonePreflight'       { Invoke-Psql -Files @((Join-Path $kit 'clone-preflight.sql')) -Out 'clone-preflight.txt' }
    'BaselineRequirements' { Invoke-Psql -Files @((Join-Path $rel 'baseline-requirements.sql')) -Out 'baseline-requirements.txt' }
    'S3Diagnostics'        { Invoke-Psql -Files @((Join-Path $rel 's3-constraint-diagnostics.sql')) -Out 's3-constraint-diagnostics.txt' }
    'AppSumoInventory'     { Invoke-Psql -Files @((Join-Path $rel 'appsumo-inventory.sql')) -Out 'appsumo-inventory.txt' }
    'Preflight'            { Invoke-Psql -Files @((Join-Path $rel 'preflight.sql')) -Out 'preflight.txt' }
    'MarkClone'            { Invoke-Psql -Files @((Join-Path $kit 'clone-marker.sql')) -Out 'clone-marker.txt' -SingleTransaction }
    'Bundle' {
        Invoke-Psql -Files @((Join-Path $kit 'write-guard.sql'), (Join-Path $rel 'production-bundle.sql')) -Out 'bundle.txt' -SingleTransaction
        Write-Host 'Bundle applied in one transaction. Now run -Step Postcheck.' -ForegroundColor Green
    }
    'Postcheck' {
        Invoke-Psql -Files @((Join-Path $rel 'postcheck.sql')) -Out 'postcheck.txt'
        $bad = Test-PostcheckOutput -Path (Join-Path $OutDir 'postcheck.txt')
        if ($bad -ne 0) { Write-Host "postcheck.sql: $bad row(s) not true (or no rows parsed). Do NOT continue." -ForegroundColor Red; exit 1 }
        Write-Host 'postcheck.sql: every row true.' -ForegroundColor Green
    }
    'H2' {
        $h2 = Join-Path $repo 'supabase\migration-drafts\20261221030000_organization_self_service.sql'
        Invoke-Psql -Files @((Join-Path $kit 'write-guard.sql'), $h2) -Out 'h2.txt' -SingleTransaction
        Write-Host 'H2 applied in one transaction. Now run -Step PostcheckH2.' -ForegroundColor Green
    }
    'PostcheckH2' {
        Invoke-Psql -Files @((Join-Path $kit 'postcheck-h2.sql')) -Out 'postcheck-h2.txt'
        $bad = Test-PostcheckOutput -Path (Join-Path $OutDir 'postcheck-h2.txt')
        if ($bad -ne 0) { Write-Host "postcheck-h2.sql: $bad row(s) not true (or no rows parsed)." -ForegroundColor Red; exit 1 }
        Write-Host 'postcheck-h2.sql: every row true.' -ForegroundColor Green
    }
    'Reconcile' { Invoke-Psql -Files @((Join-Path $rel 'credit-reconciliation.sql')) -Out 'credit-reconciliation.txt' }
}
