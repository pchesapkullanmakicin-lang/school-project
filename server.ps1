param(
  [int]$Port = 3000
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$PublicDir = Join-Path $Root "public"
$DataDir = Join-Path $Root "data"
$DbPath = Join-Path $DataDir "tracker-powershell.json"
$Sessions = @{}

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

function New-EmptyState {
  [pscustomobject]@{
    admins = @()
    users = @()
    locations = @()
  }
}

function Save-State {
  param($State)
  ConvertTo-Json -InputObject $State -Depth 12 | Set-Content -Path $DbPath -Encoding UTF8
}

function Read-State {
  if (-not (Test-Path $DbPath)) {
    $state = New-EmptyState
    Save-State $state
    return $state
  }

  $state = Get-Content -Path $DbPath -Raw -Encoding UTF8 | ConvertFrom-Json

  [pscustomobject]@{
    admins = @($state.admins)
    users = @($state.users)
    locations = @($state.locations)
  }
}

function New-PasswordHash {
  param([string]$Password, [byte[]]$Salt)

  if (-not $Salt) {
    $Salt = New-Object byte[] 16
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($Salt)
    $rng.Dispose()
  }

  $derive = [System.Security.Cryptography.Rfc2898DeriveBytes]::new($Password, $Salt, 100000)
  $hash = $derive.GetBytes(32)
  $derive.Dispose()

  "$([Convert]::ToBase64String($Salt)):$([Convert]::ToBase64String($hash))"
}

function Test-Password {
  param([string]$Password, [string]$StoredHash)

  try {
    $parts = $StoredHash.Split(":")
    if ($parts.Count -ne 2) { return $false }

    $salt = [Convert]::FromBase64String($parts[0])
    $expected = [Convert]::FromBase64String($parts[1])
    $actual = [Convert]::FromBase64String((New-PasswordHash -Password $Password -Salt $salt).Split(":")[1])

    if ($expected.Length -ne $actual.Length) { return $false }

    $diff = 0
    for ($i = 0; $i -lt $expected.Length; $i++) {
      $diff = $diff -bor ($expected[$i] -bxor $actual[$i])
    }

    return $diff -eq 0
  } catch {
    return $false
  }
}

function Seed-Admin {
  $state = Read-State
  $username = if ($env:ADMIN_USERNAME) { $env:ADMIN_USERNAME } else { "admin" }
  $password = if ($env:ADMIN_PASSWORD) { $env:ADMIN_PASSWORD } else { "admin123" }
  $existing = @($state.admins | Where-Object { $_.username -eq $username })

  if ($existing.Count -eq 0) {
    $state.admins = @($state.admins) + [pscustomobject]@{
      id = [guid]::NewGuid().ToString()
      username = $username
      passwordHash = New-PasswordHash -Password $password
      createdAt = (Get-Date).ToUniversalTime().ToString("o")
    }
    Save-State $state
  }
}

function Sanitize-DisplayName {
  param($Value)

  $name = ([string]$(if ($Value) { $Value } else { "Misafir" })).Replace("<", "").Replace(">", "").Trim()
  if ($name.Length -gt 64) {
    $name = $name.Substring(0, 64)
  }
  if ($name.Length -eq 0) { return "Misafir" }
  return $name
}

function Sanitize-UserId {
  param($Value)

  $id = ([string]$Value).Trim()
  $id = [regex]::Replace($id, "[^a-zA-Z0-9_.-]", "")
  if ($id.Length -gt 40) {
    $id = $id.Substring(0, 40)
  }
  return $id
}

function Upsert-User {
  param([string]$UserId, [string]$DisplayName, [string]$Color)

  $state = Read-State
  $now = (Get-Date).ToUniversalTime().ToString("o")
  $existing = @($state.users | Where-Object { $_.id -eq $UserId } | Select-Object -First 1)
  $createdAt = if ($existing.Count -gt 0) { $existing[0].createdAt } else { $now }
  $state.users = @($state.users | Where-Object { $_.id -ne $UserId })
  $state.users = @($state.users) + [pscustomobject]@{
    id = $UserId
    displayName = $DisplayName
    color = $Color
    passwordHash = if ($existing.Count -gt 0) { $existing[0].passwordHash } else { $null }
    isActive = $true
    createdAt = $createdAt
    lastSeenAt = $now
  }
  Save-State $state
}

function Register-User {
  param([string]$UserId, [string]$DisplayName, [string]$Password, [string]$Color)

  $state = Read-State
  $now = (Get-Date).ToUniversalTime().ToString("o")
  $existing = @($state.users | Where-Object { $_.id -eq $UserId } | Select-Object -First 1)

  if ($existing.Count -gt 0 -and $existing[0].passwordHash) {
    return [pscustomobject]@{ ok = $false; error = "Bu ID kullaniliyor" }
  }

  $state.users = @($state.users | Where-Object { $_.id -ne $UserId })
  $state.users = @($state.users) + [pscustomobject]@{
    id = $UserId
    displayName = $DisplayName
    color = $Color
    passwordHash = New-PasswordHash -Password $Password
    isActive = $true
    createdAt = if ($existing.Count -gt 0) { $existing[0].createdAt } else { $now }
    lastSeenAt = $now
  }
  Save-State $state

  [pscustomobject]@{
    ok = $true
    userId = $UserId
    displayName = $DisplayName
    color = $Color
  }
}

function Login-User {
  param([string]$UserId, [string]$Password)

  $state = Read-State
  $user = @($state.users | Where-Object { $_.id -eq $UserId } | Select-Object -First 1)

  if ($user.Count -eq 0 -or -not $user[0].passwordHash -or -not (Test-Password -Password $Password -StoredHash $user[0].passwordHash)) {
    return [pscustomobject]@{ ok = $false; error = "Giris basarisiz" }
  }

  $user[0].isActive = $true
  $user[0].lastSeenAt = (Get-Date).ToUniversalTime().ToString("o")
  Save-State $state

  [pscustomobject]@{
    ok = $true
    userId = $user[0].id
    displayName = $user[0].displayName
    color = $user[0].color
  }
}

function Mark-UserInactive {
  param([string]$UserId)

  if (-not $UserId) { return }

  $state = Read-State
  $now = (Get-Date).ToUniversalTime().ToString("o")
  foreach ($user in $state.users) {
    if ($user.id -eq $UserId) {
      $user.isActive = $false
      $user.lastSeenAt = $now
    }
  }
  Save-State $state
}

function Mark-UserActive {
  param([string]$UserId)

  if (-not $UserId) { return }

  $state = Read-State
  $now = (Get-Date).ToUniversalTime().ToString("o")
  foreach ($user in $state.users) {
    if ($user.id -eq $UserId) {
      $user.isActive = $true
      $user.lastSeenAt = $now
    }
  }
  Save-State $state
}

function Remove-User {
  param([string]$UserId)

  if (-not $UserId) { return }

  $state = Read-State
  $state.users = @($state.users | Where-Object { $_.id -ne $UserId })
  $state.locations = @($state.locations | Where-Object { $_.userId -ne $UserId })
  Save-State $state
}

function Clear-Locations {
  $state = Read-State
  $state.locations = @()
  Save-State $state
}

function Save-Location {
  param([string]$UserId, [double]$Latitude, [double]$Longitude, $Accuracy)

  $state = Read-State
  $now = (Get-Date).ToUniversalTime().ToString("o")
  $found = $false

  foreach ($user in $state.users) {
    if ($user.id -eq $UserId) {
      $user.isActive = $true
      $user.lastSeenAt = $now
      $found = $true
    }
  }

  if (-not $found) {
    $state.users = @($state.users) + [pscustomobject]@{
      id = $UserId
      displayName = "Misafir"
      color = "#1f8a70"
      isActive = $true
      createdAt = $now
      lastSeenAt = $now
    }
  }

  $state.locations = @($state.locations) + [pscustomobject]@{
    id = [guid]::NewGuid().ToString()
    userId = $UserId
    latitude = $Latitude
    longitude = $Longitude
    accuracy = $Accuracy
    createdAt = $now
  }

  if (@($state.locations).Count -gt 5000) {
    $state.locations = @($state.locations)[-5000..-1]
  }

  Save-State $state
}

function Get-LatestLocations {
  param([bool]$IncludeInactive = $false)

  $state = Read-State
  $latest = @{}
  foreach ($location in $state.locations) {
    $latest[$location.userId] = $location
  }

  $cutoff = (Get-Date).ToUniversalTime().AddSeconds(-30)
  $rows = @()

  foreach ($user in $state.users) {
    $lastSeen = [datetime]$user.lastSeenAt
    $isActive = [bool]$user.isActive -and $lastSeen -ge $cutoff
    if ((-not $IncludeInactive) -and (-not $isActive)) { continue }

    $location = $latest[$user.id]
    $rows += [pscustomobject]@{
      id = $user.id
      displayName = $user.displayName
      color = $user.color
      isActive = $isActive
      latitude = if ($location) { [double]$location.latitude } else { $null }
      longitude = if ($location) { [double]$location.longitude } else { $null }
      accuracy = if ($location) { $location.accuracy } else { $null }
      lastSeenAt = $user.lastSeenAt
      locationAt = if ($location) { $location.createdAt } else { $null }
    }
  }

  @($rows | Sort-Object { [datetime]$_.lastSeenAt } -Descending)
}

function Get-Stats {
  $state = Read-State
  $cutoff = (Get-Date).ToUniversalTime().AddSeconds(-30)
  $active = @($state.users | Where-Object { [bool]$_.isActive -and ([datetime]$_.lastSeenAt) -ge $cutoff }).Count

  [pscustomobject]@{
    activeUsers = $active
    totalUsers = @($state.users).Count
    totalLocations = @($state.locations).Count
  }
}

function Find-Admin {
  param([string]$Username)
  $state = Read-State
  @($state.admins | Where-Object { $_.username -eq $Username } | Select-Object -First 1)
}

function Get-Cookies {
  param($Headers)

  $cookies = @{}
  $raw = $Headers["cookie"]
  if (-not $raw) { return $cookies }

  foreach ($item in $raw.Split(";")) {
    $pair = $item.Trim()
    if (-not $pair) { continue }
    $index = $pair.IndexOf("=")
    if ($index -lt 1) { continue }

    $key = [Uri]::UnescapeDataString($pair.Substring(0, $index))
    $value = [Uri]::UnescapeDataString($pair.Substring($index + 1))
    $cookies[$key] = $value
  }

  $cookies
}

function ConvertFrom-FormBody {
  param([string]$Raw)

  $body = @{}
  if (-not $Raw) { return $body }

  foreach ($item in $Raw.Split("&")) {
    if (-not $item) { continue }
    $parts = $item.Split("=", 2)
    $key = [Uri]::UnescapeDataString($parts[0].Replace("+", " "))
    $value = if ($parts.Count -gt 1) { [Uri]::UnescapeDataString($parts[1].Replace("+", " ")) } else { "" }
    $body[$key] = $value
  }

  $body
}

function Get-BodyObject {
  param($Request)

  $contentType = $Request.Headers["content-type"]
  if ($contentType -and $contentType.ToLowerInvariant().Contains("application/json")) {
    if (-not $Request.Body) { return @{} }
    return $Request.Body | ConvertFrom-Json
  }

  ConvertFrom-FormBody $Request.Body
}

function Get-BodyValue {
  param($Body, [string]$Name, $Default = "")

  if ($Body -is [hashtable] -and $Body.ContainsKey($Name)) { return $Body[$Name] }
  if ($Body -and $Body.PSObject.Properties[$Name]) { return $Body.PSObject.Properties[$Name].Value }
  return $Default
}

function Write-Response {
  param($Client, [int]$Status, [byte[]]$BodyBytes, [hashtable]$Headers)

  $reasons = @{
    200 = "OK"
    302 = "Found"
    400 = "Bad Request"
    403 = "Forbidden"
    404 = "Not Found"
    500 = "Internal Server Error"
  }

  if (-not $Headers) { $Headers = @{} }
  $Headers["Content-Length"] = $BodyBytes.Length
  $Headers["Connection"] = "close"

  $head = "HTTP/1.1 $Status $($reasons[$Status])`r`n"
  foreach ($key in $Headers.Keys) {
    $head += "${key}: $($Headers[$key])`r`n"
  }
  $head += "`r`n"

  $stream = $Client.GetStream()
  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($head)
  $stream.Write($headerBytes, 0, $headerBytes.Length)
  if ($BodyBytes.Length -gt 0) {
    $stream.Write($BodyBytes, 0, $BodyBytes.Length)
  }
  $stream.Flush()
  $Client.Close()
}

function Send-Text {
  param($Client, [int]$Status, [string]$Text, [string]$ContentType = "text/plain; charset=utf-8", [hashtable]$Headers = @{})

  $Headers["Content-Type"] = $ContentType
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
  Write-Response -Client $Client -Status $Status -BodyBytes $bytes -Headers $Headers
}

function Send-Json {
  param($Client, $Data, [int]$Status = 200, [hashtable]$Headers = @{})

  $json = ConvertTo-Json -InputObject $Data -Depth 12
  Send-Text -Client $Client -Status $Status -Text $json -ContentType "application/json; charset=utf-8" -Headers $Headers
}

function Send-Redirect {
  param($Client, [string]$Location, [hashtable]$Headers = @{})

  $Headers["Location"] = $Location
  Write-Response -Client $Client -Status 302 -BodyBytes ([byte[]]@()) -Headers $Headers
}

function Get-MimeType {
  param([string]$Path)

  switch ([System.IO.Path]::GetExtension($Path).ToLowerInvariant()) {
    ".html" { "text/html; charset=utf-8" }
    ".css" { "text/css; charset=utf-8" }
    ".js" { "text/javascript; charset=utf-8" }
    ".png" { "image/png" }
    ".jpg" { "image/jpeg" }
    ".jpeg" { "image/jpeg" }
    ".svg" { "image/svg+xml" }
    default { "application/octet-stream" }
  }
}

function Send-Static {
  param($Client, [string]$FileName)

  $publicFull = [System.IO.Path]::GetFullPath($PublicDir)
  $filePath = [System.IO.Path]::GetFullPath((Join-Path $PublicDir $FileName))
  $publicRoot = $publicFull.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar

  if (-not ($filePath.Equals($publicFull, [System.StringComparison]::OrdinalIgnoreCase) -or $filePath.StartsWith($publicRoot, [System.StringComparison]::OrdinalIgnoreCase))) {
    Send-Text -Client $Client -Status 403 -Text "Erisim reddedildi"
    return
  }

  if ((-not (Test-Path $filePath)) -or (Test-Path $filePath -PathType Container)) {
    Send-Text -Client $Client -Status 404 -Text "Bulunamadi"
    return
  }

  Write-Response -Client $Client -Status 200 -BodyBytes ([System.IO.File]::ReadAllBytes($filePath)) -Headers @{
    "Content-Type" = Get-MimeType $filePath
  }
}

function Read-Request {
  param($Client)

  $stream = $Client.GetStream()
  $memory = New-Object System.IO.MemoryStream
  $buffer = New-Object byte[] 4096
  $headerEnd = -1
  $delimiterLength = 4

  while ($headerEnd -lt 0) {
    $read = $stream.Read($buffer, 0, $buffer.Length)
    if ($read -le 0) { return $null }
    $memory.Write($buffer, 0, $read)

    $text = [System.Text.Encoding]::ASCII.GetString($memory.ToArray())
    $headerEnd = $text.IndexOf("`r`n`r`n")
    $delimiterLength = 4
    if ($headerEnd -lt 0) {
      $headerEnd = $text.IndexOf("`n`n")
      $delimiterLength = 2
    }

    if ($memory.Length -gt 65536) { throw "Header cok buyuk" }
  }

  $all = $memory.ToArray()
  $headerText = [System.Text.Encoding]::ASCII.GetString($all, 0, $headerEnd)
  $lines = $headerText -split "`r?`n"
  $requestParts = $lines[0].Split(" ")
  if ($requestParts.Count -lt 2) { return $null }

  $headers = @{}
  for ($i = 1; $i -lt $lines.Count; $i++) {
    $index = $lines[$i].IndexOf(":")
    if ($index -lt 1) { continue }
    $headers[$lines[$i].Substring(0, $index).Trim().ToLowerInvariant()] = $lines[$i].Substring($index + 1).Trim()
  }

  $contentLength = 0
  if ($headers["content-length"]) {
    [int]::TryParse($headers["content-length"], [ref]$contentLength) | Out-Null
  }

  $bodyBytes = New-Object byte[] $contentLength
  $bodyStart = $headerEnd + $delimiterLength
  $already = [Math]::Min([Math]::Max(0, $all.Length - $bodyStart), $contentLength)
  if ($already -gt 0) {
    [Array]::Copy($all, $bodyStart, $bodyBytes, 0, $already)
  }

  $offset = $already
  while ($offset -lt $contentLength) {
    $read = $stream.Read($bodyBytes, $offset, $contentLength - $offset)
    if ($read -le 0) { break }
    $offset += $read
  }

  $target = $requestParts[1]
  $uri = [Uri]"http://localhost$target"

  [pscustomobject]@{
    Method = $requestParts[0].ToUpperInvariant()
    Path = [Uri]::UnescapeDataString($uri.AbsolutePath)
    Headers = $headers
    Cookies = Get-Cookies $headers
    Body = [System.Text.Encoding]::UTF8.GetString($bodyBytes)
  }
}

function Get-VisitorId {
  param($Request, [hashtable]$ResponseHeaders)

  if ($Request.Cookies["visitorId"]) {
    return $Request.Cookies["visitorId"]
  }

  $id = [guid]::NewGuid().ToString()
  $ResponseHeaders["Set-Cookie"] = "visitorId=$id; Path=/; SameSite=Lax; Max-Age=31536000"
  return $id
}

function Test-AdminSession {
  param($Request)

  $sessionId = $Request.Cookies["adminSession"]
  return $sessionId -and $Sessions.ContainsKey($sessionId)
}

function Handle-Request {
  param($Client, $Request)

  if (-not $Request) {
    Send-Text -Client $Client -Status 400 -Text "Gecersiz istek"
    return
  }

  if ($Request.Method -eq "GET" -and $Request.Path -eq "/") {
    Send-Static -Client $Client -FileName "index.html"
    return
  }

  if ($Request.Method -eq "GET" -and $Request.Path -eq "/api/locations") {
    Send-Json -Client $Client -Data (@(Get-LatestLocations))
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/api/register") {
    $headers = @{}
    $body = Get-BodyObject $Request
    $userId = Sanitize-UserId (Get-BodyValue -Body $body -Name "userId")
    $displayName = Sanitize-DisplayName (Get-BodyValue -Body $body -Name "displayName")
    $password = [string](Get-BodyValue -Body $body -Name "password")
    $color = [string](Get-BodyValue -Body $body -Name "color" -Default "#1f8a70")
    if ($color -notmatch "^#[0-9a-fA-F]{6}$") { $color = "#1f8a70" }

    if (-not $userId -or -not $displayName -or $password.Length -lt 4) {
      Send-Json -Client $Client -Data ([pscustomobject]@{ ok = $false; error = "Kayit bilgileri eksik" }) -Status 400
      return
    }

    $result = Register-User -UserId $userId -DisplayName $displayName -Password $password -Color $color
    if (-not $result.ok) {
      Send-Json -Client $Client -Data $result -Status 409
      return
    }

    $headers["Set-Cookie"] = "visitorId=$userId; Path=/; SameSite=Lax; Max-Age=31536000"
    Send-Json -Client $Client -Data $result -Headers $headers
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/api/login") {
    $headers = @{}
    $body = Get-BodyObject $Request
    $userId = Sanitize-UserId (Get-BodyValue -Body $body -Name "userId")
    $password = [string](Get-BodyValue -Body $body -Name "password")
    $result = Login-User -UserId $userId -Password $password

    if (-not $result.ok) {
      Send-Json -Client $Client -Data $result -Status 401
      return
    }

    $headers["Set-Cookie"] = "visitorId=$userId; Path=/; SameSite=Lax; Max-Age=31536000"
    Send-Json -Client $Client -Data $result -Headers $headers
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/api/join") {
    $headers = @{}
    $body = Get-BodyObject $Request
    $userId = Sanitize-UserId (Get-BodyValue -Body $body -Name "userId")
    if (-not $userId) {
      Send-Json -Client $Client -Data ([pscustomobject]@{ ok = $false; error = "Kullanici ID gerekli" }) -Status 400
      return
    }
    $headers["Set-Cookie"] = "visitorId=$userId; Path=/; SameSite=Lax; Max-Age=31536000"
    $displayName = Sanitize-DisplayName (Get-BodyValue -Body $body -Name "displayName" -Default "Misafir")
    $color = [string](Get-BodyValue -Body $body -Name "color" -Default "#1f8a70")
    if ($color -notmatch "^#[0-9a-fA-F]{6}$") { $color = "#1f8a70" }

    Upsert-User -UserId $userId -DisplayName $displayName -Color $color
    Send-Json -Client $Client -Data ([pscustomobject]@{ ok = $true; userId = $userId }) -Headers $headers
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/api/location") {
    $headers = @{}
    $body = Get-BodyObject $Request
    $userId = Get-VisitorId -Request $Request -ResponseHeaders $headers
    $latitude = [double](Get-BodyValue -Body $body -Name "latitude" -Default "NaN")
    $longitude = [double](Get-BodyValue -Body $body -Name "longitude" -Default "NaN")
    $accuracy = Get-BodyValue -Body $body -Name "accuracy" -Default $null

    if ([double]::IsNaN($latitude) -or [double]::IsNaN($longitude) -or $latitude -lt -90 -or $latitude -gt 90 -or $longitude -lt -180 -or $longitude -gt 180) {
      Send-Json -Client $Client -Data ([pscustomobject]@{ ok = $false; error = "Gecersiz konum" }) -Status 400 -Headers $headers
      return
    }

    Save-Location -UserId $userId -Latitude $latitude -Longitude $longitude -Accuracy $accuracy
    Send-Json -Client $Client -Data ([pscustomobject]@{ ok = $true }) -Headers $headers
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/api/leave") {
    Mark-UserInactive -UserId $Request.Cookies["visitorId"]
    Send-Json -Client $Client -Data ([pscustomobject]@{ ok = $true })
    return
  }

  if ($Request.Method -eq "GET" -and $Request.Path -eq "/admin/login") {
    Send-Static -Client $Client -FileName "admin-login.html"
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/admin/login") {
    $body = Get-BodyObject $Request
    $username = [string](Get-BodyValue -Body $body -Name "username")
    $password = [string](Get-BodyValue -Body $body -Name "password")
    $admin = @(Find-Admin $username)

    if ($admin.Count -eq 0 -or -not (Test-Password -Password $password -StoredHash $admin[0].passwordHash)) {
      Send-Redirect -Client $Client -Location "/admin/login?error=1"
      return
    }

    $sessionId = [guid]::NewGuid().ToString()
    $Sessions[$sessionId] = [pscustomobject]@{ adminId = $admin[0].id; username = $admin[0].username; createdAt = Get-Date }
    Send-Redirect -Client $Client -Location "/admin" -Headers @{
      "Set-Cookie" = "adminSession=$sessionId; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800"
    }
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/admin/logout") {
    $sessionId = $Request.Cookies["adminSession"]
    if ($sessionId) { $Sessions.Remove($sessionId) }
    Send-Redirect -Client $Client -Location "/admin/login" -Headers @{
      "Set-Cookie" = "adminSession=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
    }
    return
  }

  if ($Request.Method -eq "GET" -and $Request.Path -eq "/admin") {
    if (-not (Test-AdminSession $Request)) {
      Send-Redirect -Client $Client -Location "/admin/login"
      return
    }
    Send-Static -Client $Client -FileName "admin.html"
    return
  }

  if ($Request.Method -eq "GET" -and $Request.Path -eq "/admin/api/dashboard") {
    if (-not (Test-AdminSession $Request)) {
      Send-Redirect -Client $Client -Location "/admin/login"
      return
    }
    Send-Json -Client $Client -Data ([pscustomobject]@{
      stats = Get-Stats
      users = @(Get-LatestLocations -IncludeInactive $true)
    })
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/admin/api/users/deactivate") {
    if (-not (Test-AdminSession $Request)) {
      Send-Redirect -Client $Client -Location "/admin/login"
      return
    }

    $body = Get-BodyObject $Request
    Mark-UserInactive -UserId ([string](Get-BodyValue -Body $body -Name "userId"))
    Send-Json -Client $Client -Data ([pscustomobject]@{
      ok = $true
      stats = Get-Stats
      users = @(Get-LatestLocations -IncludeInactive $true)
    })
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/admin/api/users/activate") {
    if (-not (Test-AdminSession $Request)) {
      Send-Redirect -Client $Client -Location "/admin/login"
      return
    }

    $body = Get-BodyObject $Request
    Mark-UserActive -UserId ([string](Get-BodyValue -Body $body -Name "userId"))
    Send-Json -Client $Client -Data ([pscustomobject]@{
      ok = $true
      stats = Get-Stats
      users = @(Get-LatestLocations -IncludeInactive $true)
    })
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/admin/api/users/delete") {
    if (-not (Test-AdminSession $Request)) {
      Send-Redirect -Client $Client -Location "/admin/login"
      return
    }

    $body = Get-BodyObject $Request
    Remove-User -UserId ([string](Get-BodyValue -Body $body -Name "userId"))
    Send-Json -Client $Client -Data ([pscustomobject]@{
      ok = $true
      stats = Get-Stats
      users = @(Get-LatestLocations -IncludeInactive $true)
    })
    return
  }

  if ($Request.Method -eq "POST" -and $Request.Path -eq "/admin/api/locations/clear") {
    if (-not (Test-AdminSession $Request)) {
      Send-Redirect -Client $Client -Location "/admin/login"
      return
    }

    Clear-Locations
    Send-Json -Client $Client -Data ([pscustomobject]@{
      ok = $true
      stats = Get-Stats
      users = @(Get-LatestLocations -IncludeInactive $true)
    })
    return
  }

  if ($Request.Method -eq "GET" -and $Request.Path.StartsWith("/")) {
    Send-Static -Client $Client -FileName $Request.Path.TrimStart("/")
    return
  }

  Send-Text -Client $Client -Status 404 -Text "Bulunamadi"
}

function Open-SiteInBrowser {
  param([string]$Url)

  $chromePaths = @(
    (Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe"),
    (Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe"),
    (Join-Path $env:LocalAppData "Google\Chrome\Application\chrome.exe")
  ) | Where-Object { $_ -and (Test-Path $_) }

  if ($chromePaths.Count -gt 0) {
    Start-Process -FilePath $chromePaths[0] -ArgumentList $Url
    return
  }

  $chromeCommand = Get-Command "chrome.exe" -ErrorAction SilentlyContinue
  if ($chromeCommand) {
    Start-Process -FilePath $chromeCommand.Source -ArgumentList $Url
    return
  }

  Start-Process $Url
}

Seed-Admin

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()

Write-Host ""
Write-Host "Canli konum takip sistemi calisiyor."
Write-Host "Site:  http://localhost:$Port"
Write-Host "Admin: http://localhost:$Port/admin"
Write-Host ""
Write-Host "Admin kullanici adi: admin"
Write-Host "Admin sifre: admin123"
Write-Host ""
Write-Host "Kapatmak icin bu pencereyi kapatabilir veya Ctrl+C yapabilirsin."
Write-Host ""

try {
  Open-SiteInBrowser "http://localhost:$Port"
} catch {
}

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $request = Read-Request $client
      Handle-Request -Client $client -Request $request
    } catch {
      try {
        Send-Json -Client $client -Data ([pscustomobject]@{ ok = $false; error = "Sunucu hatasi" }) -Status 500
      } catch {
        $client.Close()
      }
      Write-Host $_.Exception.Message
    }
  }
} finally {
  $listener.Stop()
}
