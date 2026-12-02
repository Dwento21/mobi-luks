<#
  Показує реальні рядки OData 1С: залишки, склади, характеристики (лише читання).
  Запуск: powershell -ExecutionPolicy Bypass -File .\check-1c-odata-rows.ps1
  Звіт: 1c-odata-rows-report.txt
#>
param(
  [string]$BaseUrl = "http://localhost/oven/odata/standard.odata",
  [string]$ReportPath = ".\1c-odata-rows-report.txt"
)
$ErrorActionPreference = 'Stop'
$BaseUrl = $BaseUrl.TrimEnd('/')
$cred = Get-Credential -Message "Користувач 1С (читання)"
$pair = "{0}:{1}" -f $cred.UserName, $cred.GetNetworkCredential().Password
$headers = @{ Authorization = "Basic " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($pair)); Accept = 'application/json' }
$report = New-Object System.Collections.Generic.List[string]
function Log([string]$line) { Write-Host $line; $report.Add($line) }
function Get-Raw([string]$url) {
  try {
    $r = Invoke-WebRequest -Uri $url -Headers $headers -UseBasicParsing -TimeoutSec 180
    $ms = New-Object System.IO.MemoryStream; $r.RawContentStream.Position = 0; $r.RawContentStream.CopyTo($ms)
    return @{ ok = $true; code = [int]$r.StatusCode; text = [Text.Encoding]::UTF8.GetString($ms.ToArray()) }
  } catch {
    $c = 0; try { $c = [int]$_.Exception.Response.StatusCode } catch {}
    return @{ ok = $false; code = $c; text = $_.Exception.Message }
  }
}
function Show([string]$title, [string]$path, [int]$n = 900) {
  $r = Get-Raw "$BaseUrl/$path"
  Log ("`n--- {0}  [{1}]" -f $title, $r.code)
  $s = ($r.text -replace "[\r\n\t]+", ' ')
  if ($s.Length -gt $n) { $s = $s.Substring(0, $n) + ' ...' }
  Log "  $s"
}

Log "=== 1C OData rows $(Get-Date -Format s) ==="
Show 'Залишки Balance() - 2 рядки' 'AccumulationRegister_Запасы/Balance()?$top=2&$format=json' 1200
Show 'Залишки Balance() - кількість' 'AccumulationRegister_Запасы/Balance()/$count' 60
Show 'Склади / структурні одиниці' 'Catalog_СтруктурныеЕдиницы?$select=Ref_Key,Description&$format=json' 2500
Show 'Характеристики - 1 рядок' 'Catalog_ХарактеристикиНоменклатуры?$top=1&$format=json' 900
Show 'Номенклатура - 1 рядок' 'Catalog_Номенклатура?$top=1&$format=json' 900
foreach ($p in 'InformationRegister_ЦеныНоменклатуры/SliceLast()', 'InformationRegister_ЦіниНоменклатури/SliceLast()', 'InformationRegister_ЦеныНоменклатуры') {
  Show "Ціни $p" ($p + '?$top=1&$format=json') 500
}
$report | Set-Content -Encoding UTF8 $ReportPath
Write-Host "`nГотово. Звіт: $ReportPath"
