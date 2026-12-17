[CmdletBinding()]
param(
    [switch]$DryRun,
    [switch]$Inspect,
    [string]$FtpHost = 'glcv3.hostico.ro',
    [string]$WslDistribution = 'Ubuntu',
    [ValidatePattern('^[a-f0-9]{64}$')]
    [string]$Release,
    [ValidateSet('/home/rctcvope/public_html/vladcapa', '/home/rctcvope/public_html', '/home/rctcvope')]
    [string]$VerifiedFtpRoot,
    [switch]$RuntimeReady
)

$ErrorActionPreference = 'Stop'
$launcher = Get-Command py.exe -ErrorAction Stop
$arguments = @('-3', (Join-Path $PSScriptRoot 'infra/hostico/deploy.py'), '--host', $FtpHost, '--wsl-distribution', $WslDistribution)
if ($DryRun) { $arguments += '--dry-run' }
if ($Inspect) { $arguments += '--inspect' }
if ($Release) { $arguments += @('--release', $Release.ToLowerInvariant()) }
if ($VerifiedFtpRoot) { $arguments += @('--verified-ftp-root', $VerifiedFtpRoot) }
if ($RuntimeReady) { $arguments += '--runtime-ready' }
& $launcher.Source @arguments
if ($LASTEXITCODE -ne 0) { throw "SPILL deployment did not complete (exit $LASTEXITCODE)." }
