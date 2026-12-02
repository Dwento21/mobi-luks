<#
  Діагностика OData-публікації 1С (лише читання, нічого не змінює в 1С).
  Запускати на комп'ютері, звідки 1С відкривається (віддалений стіл).

  Приклад:
    powershell -ExecutionPolicy Bypass -File .\check-1c-odata.ps1 -BaseUrl "http://localhost/oven/odata/standard.odata"

  Логін і пароль запитуються при запуску й нікуди не записуються.
  Результат зберігається у файл 1c-odata-report.txt (без пароля) - надішліть його вміст.
#>
param(
  [Parameter(Mandatory = $true)][string]$BaseUrl,
  [string]$ReportPath = ".\1c-odata-report.txt"
)

$ErrorActionPreference = 'Stop'
$BaseUrl = $BaseUrl.TrimEnd('/')
$cred = Get-Credential -Message "Користувач 1С (достатньо прав на читання)"
$pair = "{0}:{1}" -f $cred.UserName, $cred.GetNetworkCredential().Password
$auth = "Basic " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($pair))
$headers = @{ Authorization = $auth; Accept = 'application/json' }

$report = New-Object System.Collections.Generic.List[string]
function Log([string]$line) { Write-Host $line; $report.Add($line) }

function Get-Text([string]$url) {
  $r = Invoke-WebRequest -Uri $url -Headers $headers -UseBasicParsing -TimeoutSec 120
  $ms = New-Object System.IO.MemoryStream
  $r.RawContentStream.Position = 0; $r.RawContentStream.CopyTo($ms)
  return [Text.Encoding]::UTF8.GetString($ms.ToArray())
}

function Get-Json([string]$path, [string]$query = '') {
  $sep = if ($path.Contains('?') -or $query) { '&' } else { '?' }
  $q = if ($query) { "?$query&" } else { '?' }
  $url = "$BaseUrl/$path$q`$format=json"
  return (Get-Text $url) | ConvertFrom-Json
}

Log "=== 1С OData diagnostics $(Get-Date -Format s) ==="
Log "BaseUrl: $BaseUrl"

# 1. Метадані: список сутностей
try {
  $metaText = Get-Text "$BaseUrl/`$metadata"
} catch {
  Log "ПОМИЛКА: не вдалося прочитати `$metadata: $($_.Exception.Message)"
  $report | Set-Content -Encoding UTF8 $ReportPath
  exit 1
}
[xml]$meta = $metaText
$sets = @($meta.GetElementsByTagName('EntitySet') | ForEach-Object { $_.GetAttribute('Name') })
if ($sets.Count -eq 0) {
  # `$metadata порожній - беремо список сутностей зі службового документа
  try {
    $svc = Get-Json ''
    $sets = @($svc.value | ForEach-Object { $_.name })
    Log "Список сутностей отримано зі службового документа"
  } catch { Log "Службовий документ недоступний: $($_.Exception.Message)" }
}
Log "Усього сутностей OData: $($sets.Count)"
Log "Довжина `$metadata: $($metaText.Length) символів"
Log ("Початок `$metadata: " + $metaText.Substring(0, [Math]::Min(500, $metaText.Length)).Replace("`r", ' ').Replace("`n", ' '))

# Пряма перевірка доступу до ключових сутностей (код відповіді покаже 403 чи 404)
function Try-Url([string]$path) {
  try {
    $r = Invoke-WebRequest -Uri "$BaseUrl/$path" -Headers $headers -UseBasicParsing -TimeoutSec 60
    return "OK $($r.StatusCode)"
  } catch {
    $code = ''
    try { $code = [int]$_.Exception.Response.StatusCode } catch {}
    return "ПОМИЛКА $code : $($_.Exception.Message)"
  }
}
Log "`n--- Пряма перевірка ---"
foreach ($p in @(
  '?$format=json',
  'Catalog_Номенклатура?$top=1&$format=json',
  'Catalog_Номенклатура/$count',
  'Catalog_СтруктурніОдиниці?$top=1&$format=json',
  'Catalog_Валюти?$top=1&$format=json'
)) { Log ("  {0}  =>  {1}" -f $p, (Try-Url $p)) }

$keywords = 'Номенклатур','Склад','Структурн','Ціни','Цены','Запас','Остат','Штрих','Характеристик','Бренд','Марка','Виробник','Производител','Одиниц','Единиц','Валют','ТипиЦін','ВидыЦен','Організац','Магазин'
foreach ($kw in $keywords) {
  $found = @($sets | Where-Object { $_ -like "*$kw*" })
  if ($found.Count) { Log "`n[$kw]"; $found | ForEach-Object { Log "  $_" } }
}

# 2. Кількість записів і приклади у ключових довідниках
function Probe([string]$name, [string]$select = '') {
  Log "`n--- $name ---"
  try {
    $count = (Get-Text "$BaseUrl/$name/`$count").Trim([char]0xFEFF).Trim()
    Log "Кількість: $count"
  } catch { Log "count недоступний: $($_.Exception.Message)" }
  try {
    $q = '$top=3'
    if ($select) { $q += "&`$select=$select" }
    $data = Get-Json $name $q
    $rows = if ($data.value) { $data.value } else { @() }
    foreach ($row in $rows) { Log ("  " + ($row | ConvertTo-Json -Compress -Depth 4)) }
  } catch { Log "приклад недоступний: $($_.Exception.Message)" }
}

$nomenclature = $sets | Where-Object { $_ -match '^Catalog_Номенклатур' } | Select-Object -First 1
$stores = @($sets | Where-Object { $_ -match '^Catalog_(Склад|Структурн)' })
$prices = @($sets | Where-Object { $_ -match '^InformationRegister_(Ціни|Цены)' })
$stock = @($sets | Where-Object { $_ -match '^AccumulationRegister_(Запас|Запаси|Остат|ТоварыНаСкладах)' })

if ($nomenclature) { Probe $nomenclature }
foreach ($s in $stores) { Probe $s }
foreach ($p in $prices) { Probe $p }

# 3. Залишки: перевірка віртуальної таблиці Balance()
foreach ($s in $stock) {
  Probe $s
  Log "`n--- $s/Balance() ---"
  try {
    $data = Get-Json "$s/Balance()" '$top=3'
    foreach ($row in $data.value) { Log ("  " + ($row | ConvertTo-Json -Compress -Depth 4)) }
  } catch { Log "Balance() недоступний: $($_.Exception.Message)" }
}

# 4. Усі склади/структурні одиниці повністю (потрібні для відповідності магазинам)
foreach ($s in $stores) {
  Log "`n=== Повний список: $s ==="
  try {
    $data = Get-Json $s '$select=Ref_Key,Description'
    foreach ($row in $data.value) { Log ("  {0} | {1}" -f $row.Ref_Key, $row.Description) }
  } catch { Log "недоступно: $($_.Exception.Message)" }
}

$report | Set-Content -Encoding UTF8 $ReportPath
Write-Host "`nГотово. Звіт збережено: $ReportPath"
