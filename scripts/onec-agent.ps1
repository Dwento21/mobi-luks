<#
  Агент синхронізації 1С -> сайт. Працює на сервері 1С (Windows Server 2012 R2, PowerShell 4).
  Читає OData 1С локально й надсилає сторінки на сайт по HTTPS (вхідні порти на сервері 1С не потрібні).

  1) Один раз збережіть логіни (пароль вводите ви, він шифрується для вашого облікового запису Windows):
       powershell -ExecutionPolicy Bypass -File .\onec-agent.ps1 -Setup
  2) Запуск вручну:
       powershell -ExecutionPolicy Bypass -File .\onec-agent.ps1 -SiteUrl https://ВАШ-САЙТ/api/1c/exchange/sync -Kinds stock
  3) Пробний запуск без сайту (сторінки зберігаються у папку):
       powershell -ExecutionPolicy Bypass -File .\onec-agent.ps1 -DumpDir C:\Temp\onec-dump -Kinds stock

  Kinds: catalog (товари і групи, рідко), stock (залишки по складах, кожні ~5 хвилин).
#>
param(
  [switch]$Setup,
  [string]$SiteUrl = "",
  [string]$ODataBase = "http://localhost/oven/odata/standard.odata",
  [string[]]$Kinds = @("catalog", "stock"),
  [int]$PageSize = 1000,
  [string]$DumpDir = "",
  [string]$StateDir = (Join-Path $env:USERPROFILE ".onec-agent")
)

$ErrorActionPreference = 'Stop'
# при запуску через powershell -File список "catalog,stock" приходить одним рядком
$Kinds = @($Kinds | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
New-Item -ItemType Directory -Force $StateDir | Out-Null
$logFile = Join-Path $StateDir "agent.log"
function Log([string]$msg) {
  $line = "{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg
  Write-Host $line
  Add-Content -Path $logFile -Value $line -Encoding UTF8
}

$oneCCredFile = Join-Path $StateDir "onec.cred"
$siteCredFile = Join-Path $StateDir "site.cred"

if ($Setup) {
  Get-Credential -Message "Користувач 1С для читання OData (напр. site_sync)" | Export-Clixml $oneCCredFile
  if ($SiteUrl) {
    Get-Credential -Message "Логін/пароль обміну сайту (ONE_C_EXCHANGE_USER / ONE_C_EXCHANGE_PASSWORD)" | Export-Clixml $siteCredFile
  } else {
    Write-Host "Дані сайту не збережено (не вказано -SiteUrl). Для пробного запуску з -DumpDir вони не потрібні."
  }
  Write-Host "Збережено у $StateDir"
  return
}

if (-not (Test-Path $oneCCredFile)) { throw "Немає збережених даних 1С. Запустіть з -Setup." }
$oneC = Import-Clixml $oneCCredFile
$oneCAuth = "Basic " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(("{0}:{1}" -f $oneC.UserName, $oneC.GetNetworkCredential().Password)))
$siteAuth = ""
if (-not $DumpDir) {
  if (-not $SiteUrl) { throw "Вкажіть -SiteUrl (або -DumpDir для пробного запуску)." }
  if (-not (Test-Path $siteCredFile)) { throw "Немає збережених даних сайту. Запустіть з -Setup." }
  $site = Import-Clixml $siteCredFile
  $siteAuth = "Basic " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(("{0}:{1}" -f $site.UserName, $site.GetNetworkCredential().Password)))
}

function Read-Body($response) {
  $ms = New-Object System.IO.MemoryStream
  $response.RawContentStream.Position = 0
  $response.RawContentStream.CopyTo($ms)
  return [Text.Encoding]::UTF8.GetString($ms.ToArray())
}

function Get-OneC([string]$pathAndQuery) {
  $r = Invoke-WebRequest -Uri "$ODataBase/$pathAndQuery" -Headers @{ Authorization = $oneCAuth; Accept = 'application/json' } -UseBasicParsing -TimeoutSec 300
  return Read-Body $r
}

function Invoke-Site([string]$query, [string]$json) {
  $bytes = [Text.Encoding]::UTF8.GetBytes($(if ($json) { $json } else { "{}" }))
  $r = Invoke-WebRequest -Uri "$SiteUrl`?$query" -Method Post -Body $bytes -ContentType "application/json; charset=utf-8" `
    -Headers @{ Authorization = $siteAuth } -UseBasicParsing -TimeoutSec 600
  return (Read-Body $r) | ConvertFrom-Json
}

$sources = @{
  catalog = @{
    Path   = "Catalog_Номенклатура"
    Select = "Ref_Key,Code,Description,Parent_Key,IsFolder,DeletionMark,Артикул"
    Marker = '"Ref_Key"'
    # без явного сортування 1С віддає між сторінками дублі й пропуски (пагінація нестабільна)
    OrderBy = 'Ref_Key'
    KeyPattern = '"Ref_Key":\s*"([^"]+)"'
  }
  stock = @{
    Path   = "AccumulationRegister_Запасы/Balance()"
    Select = "СтруктурнаяЕдиница,Номенклатура_Key,Характеристика_Key,КоличествоBalance"
    Marker = '"Номенклатура_Key"'
    # лише додатний залишок: лічильник 1С з цим фільтром збігається з переліком (без фільтра $count завищений)
    Filter = 'КоличествоBalance gt 0'
    OrderBy = 'Организация_Key,СтруктурнаяЕдиница,СчетУчета_Key,Номенклатура_Key,Характеристика_Key,Партия_Key,ЗаказПокупателя_Key,ЗаказНаПроизводство_Key'
  }
  prices = @{
    Path   = "InformationRegister_ЦеныНоменклатуры/SliceLast()"
    Select = "Номенклатура_Key,Характеристика_Key,Цена"
    Marker = '"Номенклатура_Key"'
    # лише роздрібна ціна магазинів Городенки (вид цін "Роздрібна Городенка"), не опт і не Львів
    Filter = "ВидЦен_Key eq guid'391d8912-31cc-11e8-80d6-e0d55e4092ea'"
    OrderBy = 'Номенклатура_Key'
  }
}

function Sync-Kind([string]$kind) {
  $src = $sources[$kind]
  $started = Get-Date

  $filterQuery = if ($src.Filter) { '?$filter=' + $src.Filter } else { '' }
  $countText = (Get-OneC ($src.Path + '/$count' + $filterQuery)).Trim([char]0xFEFF).Trim()
  if ($countText -notmatch '^\d+$') { throw "Не вдалося отримати кількість рядків ($kind): $countText" }
  $expected = [int]$countText
  Log "[$kind] у 1С рядків: $expected"

  $sync = $null
  if ($DumpDir) { $dir = Join-Path $DumpDir $kind; New-Item -ItemType Directory -Force $dir | Out-Null }
  else { $sync = (Invoke-Site "mode=begin&kind=$kind" "").sync; if (-not $sync) { throw "Сайт не відкрив сесію" } }

  $skip = 0; $pages = 0; $rows = 0; $seen = New-Object 'System.Collections.Generic.HashSet[string]'; $dups = 0
  while ($true) {
    $query = '?$format=json&$top=' + $PageSize + '&$skip=' + $skip + '&$select=' + $src.Select
    if ($src.Filter) { $query += '&$filter=' + $src.Filter }
    if ($src.OrderBy) { $query += '&$orderby=' + $src.OrderBy }
    $body = Get-OneC ($src.Path + $query)
    $count = ([regex]::Matches($body, $src.Marker)).Count
    if ($count -eq 0) { break }
    $pages++; $rows += $count
    if ($src.KeyPattern) { foreach ($m in [regex]::Matches($body, $src.KeyPattern)) { if (-not $seen.Add($m.Groups[1].Value)) { $dups++ } } }
    if ($DumpDir) { Set-Content -Path (Join-Path $dir ("page-{0:D4}.json" -f $pages)) -Value $body -Encoding UTF8 }
    else { [void](Invoke-Site "mode=page&sync=$sync" $body) }
    $skip += $PageSize
    if ($count -lt $PageSize) { break }
  }
  Log "[$kind] прочитано сторінок: $pages, рядків: $rows"

  if ($dups -gt 0) { throw "[$kind] у відповідях 1С $dups повторених записів (нестабільна пагінація). Нічого не застосовано." }
  if ($rows -ne $expected) { throw "[$kind] прочитано $rows рядків, а в 1С $expected. Нічого не застосовано." }
  if ($DumpDir) { Log "[$kind] збережено у $dir"; return }

  $result = Invoke-Site "mode=commit&sync=$sync&expected=$expected" ""
  Log ("[{0}] застосовано за {1:N1} с: {2}" -f $kind, ((Get-Date) - $started).TotalSeconds, ($result | ConvertTo-Json -Compress -Depth 5))
}

$failed = $false
foreach ($kind in $Kinds) {
  if (-not $sources.ContainsKey($kind)) { Log "Невідомий тип: $kind"; $failed = $true; continue }
  try { Sync-Kind $kind } catch { Log ("ПОМИЛКА [{0}]: {1}" -f $kind, $_.Exception.Message); $failed = $true }
}
if ($failed) { exit 1 }
