param(
  [Parameter(Mandatory=$true)][string]$Command,
  [Parameter(Mandatory=$false)][string]$JsonArgs = "[]"
)
$decoded = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($JsonArgs))
$arr = @()
if ($decoded -and $decoded.Trim().Length -gt 0) {
  $arr = ConvertFrom-Json $decoded
}
if ($null -eq $arr) { $arr = @() }
if ($arr -isnot [System.Array]) { $arr = @($arr) }
& $Command @arr
exit $LASTEXITCODE
