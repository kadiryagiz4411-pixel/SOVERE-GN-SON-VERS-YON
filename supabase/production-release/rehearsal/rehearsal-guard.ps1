# Target guard for the Production-clone rehearsal. Pure functions: no network, no psql, no file writes.
# Dot-source it:   . .\supabase\production-release\rehearsal\rehearsal-guard.ps1
#
# The connection string is read from $env:REHEARSAL_DB_URL by rehearsal.ps1 and is NEVER printed. Only the host name,
# the user name (which carries the project ref on the Supabase pooler), the port and the database name are shown.

$script:ProductionRef = 'tgexkepjmxydhmahhcnd'
$script:SandboxRef    = 'wnhbcljjbsmdjyyrhljd'

function Get-DbTarget {
    param([Parameter(Mandatory)][string]$Url)
    try { $u = [Uri]$Url } catch { return $null }
    if ($u.Scheme -notin @('postgres', 'postgresql')) { return $null }
    $user = ''
    if ($u.UserInfo) { $user = [Uri]::UnescapeDataString(($u.UserInfo -split ':', 2)[0]) }
    [pscustomobject]@{
        Host     = $u.Host
        Port     = $(if ($u.Port -gt 0) { $u.Port } else { 5432 })
        User     = $user
        Database = $u.AbsolutePath.TrimStart('/')
        Query    = $u.Query
    }
}

function Test-RehearsalTarget {
    <#
      Returns [pscustomobject]@{ Ok; Reasons; Target } and never throws.
      Ok only when ALL hold:
        1. CloneRef is a 20-character Supabase project ref
        2. CloneRef is neither the Production ref nor the Sandbox ref
        3. the host or the user name contains CloneRef (direct host db.<ref>.supabase.co, or pooler user postgres.<ref>)
        4. neither the host nor the user name contains the Production ref or the Sandbox ref (anywhere, any case)
    #>
    param(
        [Parameter(Mandatory)][string]$Url,
        [Parameter(Mandatory)][string]$CloneRef,
        [string]$ProductionRef = $script:ProductionRef,
        [string]$SandboxRef = $script:SandboxRef
    )
    $reasons = New-Object System.Collections.Generic.List[string]
    $t = Get-DbTarget -Url $Url
    if (-not $t) {
        $reasons.Add('REHEARSAL_DB_URL is not a postgres:// or postgresql:// URI')
        return [pscustomobject]@{ Ok = $false; Reasons = $reasons.ToArray(); Target = $null }
    }
    $ref = $CloneRef.Trim().ToLowerInvariant()
    if ($ref -notmatch '^[a-z0-9]{20}$') { $reasons.Add('CloneRef must be a 20-character Supabase project ref') }
    if ($ref -eq $ProductionRef.ToLowerInvariant()) { $reasons.Add('CloneRef is the PRODUCTION project ref') }
    if ($ref -eq $SandboxRef.ToLowerInvariant()) { $reasons.Add('CloneRef is the existing SANDBOX project ref (not a Production clone)') }
    $hay = ($t.Host + ' ' + $t.User).ToLowerInvariant()
    if (-not $hay.Contains($ref)) { $reasons.Add('neither the host nor the user name contains CloneRef: the URL does not point at the clone') }
    if ($hay.Contains($ProductionRef.ToLowerInvariant())) { $reasons.Add('the URL contains the PRODUCTION project ref') }
    if ($hay.Contains($SandboxRef.ToLowerInvariant())) { $reasons.Add('the URL contains the SANDBOX project ref') }
    [pscustomobject]@{ Ok = ($reasons.Count -eq 0); Reasons = $reasons.ToArray(); Target = $t }
}

function Test-PostcheckOutput {
    # postcheck.sql / postcheck-h2.sql print "name | ok" rows. Returns the number of rows that are not true.
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path $Path)) { return -1 }
    $bad = 0; $rows = 0
    foreach ($line in Get-Content $Path) {
        if ($line -match '\|\s*(t|f|true|false)\s*$') { $rows++; if ($Matches[1] -in @('f', 'false')) { $bad++ } }
    }
    if ($rows -eq 0) { return -1 }
    return $bad
}
