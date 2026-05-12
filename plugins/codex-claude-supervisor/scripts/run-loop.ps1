param(
  [Parameter(Mandatory = $true)]
  [string]$Task
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
node .\bin\supervisor.mjs $Task
