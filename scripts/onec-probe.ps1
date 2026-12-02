<#
  Діагностика пагінації OData 1С (лише читання). Використовує логін, збережений агентом (-Setup).
  Запуск: powershell -ExecutionPolicy Bypass -File .\onec-probe.ps1
#>
param(
  [string]$ODataBase = "http://localhost/oven/odata/standard.odata",
  [string]$StateDir = (Join-Path $env:USERPROFILE ".onec-agent")
)
$ErrorActionPreference = 'Stop'
$oneC = Import-Clixml (Join-Path $StateDir "onec.cred")
$auth = "Basic " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(("{0}:{1}" -f $oneC.UserName, $oneC.GetNetworkCredential().Password)))
$path = "AccumulationRegister_Запасы/Balance()"
$marker = '"Номенклатура_Key"'

function Get-Body([string]$query) {
  try {
    $r = Invoke-WebRequest -Uri "$ODataBase/$path$query" -Headers @{ Authorization = $auth; Accept = 'application/json' } -UseBasicParsing -TimeoutSec 300
    $ms = New-Object System.IO.MemoryStream; $r.RawContentStream.Position = 0; $r.RawContentStream.CopyTo($ms)
    return [Text.Encoding]::UTF8.GetString($ms.ToArray())
  } catch { return "ERR: " + $_.Exception.Message }
}
function Rows([string]$body) { if ($body.StartsWith("ERR")) { return $body }; return ([regex]::Matches($body, $marker)).Count }
function Positive([string]$body) {
  if ($body.StartsWith("ERR")) { return $body }
  return ([regex]::Matches($body, '"КоличествоBalance":\s*(?!-)[1-9]')).Count
}

$sel = '&$select=СтруктурнаяЕдиница,Номенклатура_Key,Характеристика_Key,КоличествоBalance'
Write-Host ("`$count (усі)                    : " + (Get-Body '/$count').Trim())
Write-Host ("`$count (qty gt 0)               : " + (Get-Body ('/$count?$filter=КоличествоBalance gt 0')).Trim())
$all = Get-Body ('?$format=json&$top=40000&$skip=0' + $sel)
Write-Host ("перелік без фільтра             : рядків {0}, з додатним залишком {1}" -f (Rows $all), (Positive $all))
$pos = Get-Body ('?$format=json&$top=40000&$skip=0&$filter=КоличествоBalance gt 0' + $sel)
Write-Host ("перелік qty gt 0                : рядків {0}, з додатним залишком {1}" -f (Rows $pos), (Positive $pos))
$p1 = Get-Body ('?$format=json&$top=1000&$skip=0&$filter=КоличествоBalance gt 0' + $sel)
$p2 = Get-Body ('?$format=json&$top=1000&$skip=1000&$filter=КоличествоBalance gt 0' + $sel)
Write-Host ("qty gt 0 пагінація: стор1 {0}, стор2 {1}" -f (Rows $p1), (Rows $p2))
