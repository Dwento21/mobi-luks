<#
  Діагностика OData 1С: які сутності доступні і чи віддає 1С залишки по складах (лише читання).
  Запуск:
    powershell -ExecutionPolicy Bypass -File .\check-1c-odata-stock.ps1
  Логін/пароль запитуються при запуску. Звіт: 1c-odata-stock-report.txt
#>
param(
  [string]$BaseUrl = "http://localhost/oven/odata/standard.odata",
  [string]$ReportPath = ".\1c-odata-stock-report.txt"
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
    $r = Invoke-WebRequest -Uri $url -Headers $headers -UseBasicParsing -TimeoutSec 120
    $ms = New-Object System.IO.MemoryStream
    $r.RawContentStream.Position = 0; $r.RawContentStream.CopyTo($ms)
    return @{ ok = $true; code = [int]$r.StatusCode; text = [Text.Encoding]::UTF8.GetString($ms.ToArray()) }
  } catch {
    $c = 0; try { $c = [int]$_.Exception.Response.StatusCode } catch {}
    return @{ ok = $false; code = $c; text = $_.Exception.Message }
  }
}
function Head([string]$s, [int]$n) { if ($s.Length -gt $n) { $s.Substring(0, $n) } else { $s } }

Log "=== 1C OData stock diagnostics $(Get-Date -Format s) ==="

# 1. Службовий документ у двох форматах
foreach ($q in '?$format=json', '') {
  $r = Get-Raw "$BaseUrl/$q"
  Log ("`n--- root [{0}] => {1}, {2} символів" -f $q, $r.code, $r.text.Length)
  Log ("  " + (Head ($r.text -replace "[\r\n]+", ' ') 300))
  if ($r.ok -and $r.text.Length -gt 0) {
    $names = [regex]::Matches($r.text, '(?:Catalog|InformationRegister|AccumulationRegister|Document)_[^"<>/\s]+') | ForEach-Object { $_.Value } | Sort-Object -Unique
    Log "  Знайдено імен сутностей: $(@($names).Count)"
    $key = @($names | Where-Object { $_ -match 'Запас|Запаси|Запасы|Склад|Структурн|Цін|Цен|Характеристик|Номенклатур|Штрих' })
    foreach ($n in $key) { Log "    $n" }
  }
}

# 2. Пряма перевірка кандидатів
Log "`n--- Пряма перевірка кандидатів ---"
$cands = @(
  'Catalog_Номенклатура',
  'Catalog_ХарактеристикиНоменклатури', 'Catalog_ХарактеристикиНоменклатуры',
  'Catalog_СтруктурніОдиниці', 'Catalog_СтруктурныеЕдиницы', 'Catalog_Склади', 'Catalog_Склады',
  'InformationRegister_ЦіниНоменклатури', 'InformationRegister_ЦеныНоменклатуры',
  'AccumulationRegister_Запаси', 'AccumulationRegister_Запасы',
  'AccumulationRegister_Запаси/Balance()', 'AccumulationRegister_Запасы/Balance()'
)
foreach ($c in $cands) {
  $r = Get-Raw ("$BaseUrl/" + $c + '?$top=1&$format=json')
  $suffix = if ($r.ok) { Head ($r.text -replace "[\r\n]+", ' ') 260 } else { $r.text }
  Log ("  {0}  =>  {1}  {2}" -f $c, $r.code, $suffix)
}

$report | Set-Content -Encoding UTF8 $ReportPath
Write-Host "`nГотово. Звіт збережено: $ReportPath"
