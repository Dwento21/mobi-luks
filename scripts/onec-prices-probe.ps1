<#
  Перевіряє, чи віддає OData регістр цін (лише читання). Логін береться зі збереженого агентом (-Setup).
  Запуск: powershell -ExecutionPolicy Bypass -File .\onec-prices-probe.ps1
#>
param(
  [string]$ODataBase = "http://localhost/oven/odata/standard.odata",
  [string]$StateDir = (Join-Path $env:USERPROFILE ".onec-agent")
)
$ErrorActionPreference = 'Stop'
$oneC = Import-Clixml (Join-Path $StateDir "onec.cred")
$auth = "Basic " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(("{0}:{1}" -f $oneC.UserName, $oneC.GetNetworkCredential().Password)))

function Get-Body([string]$pathAndQuery) {
  try {
    $r = Invoke-WebRequest -Uri "$ODataBase/$pathAndQuery" -Headers @{ Authorization = $auth; Accept = 'application/json' } -UseBasicParsing -TimeoutSec 300
    $ms = New-Object System.IO.MemoryStream; $r.RawContentStream.Position = 0; $r.RawContentStream.CopyTo($ms)
    return [Text.Encoding]::UTF8.GetString($ms.ToArray())
  } catch {
    $c = 0; try { $c = [int]$_.Exception.Response.StatusCode } catch {}
    return "ERR $c"
  }
}
function Head([string]$s, [int]$n) { $s = ($s -replace "[\r\n\t]+", ' '); if ($s.Length -gt $n) { $s.Substring(0, $n) + ' ...' } else { $s } }

foreach ($name in 'InformationRegister_ЦеныНоменклатуры', 'InformationRegister_ЦеныНоменклатуры/SliceLast()') {
  Write-Host "`n--- $name"
  $cnt = Get-Body ($name + '/$count')
  Write-Host ("count: " + $cnt.Trim())
  Write-Host ("rows : " + (Head (Get-Body ($name + '?$top=2&$format=json')) 1400))
}
Write-Host "`n--- Catalog_ВидыЦен"
Write-Host (Head (Get-Body 'Catalog_ВидыЦен?$format=json&$select=Ref_Key,Description') 800)
