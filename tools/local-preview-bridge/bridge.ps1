# =====================================================================
# Clone Studio Pro — Cau noi Local Preview (Local Preview Bridge) v2
#
# May chu HTTP cuc bo chi nghe o http://127.0.0.1:4173 tren may cua
# ban. Trinh sua Clone Studio Pro (chay tren muse.ai) gui ban xem
# clone toi day; cau noi ghi file xuong
#   %LOCALAPPDATA%\CloneStudioPreview\current\
# roi phuc vu lai qua HTTP that va tu mo tab trong trinh duyet —
# nho do Muse xem duoc ban clone trong Chrome cua ban du app bi
# chan o domain muse.ai.
#
# v2 (2026-11-28) them luong KIEM CHUNG TU DONG + tiep am MANIFEST
# HANH VI NGUON cua Chrome Companion, giu nguyen hop dong v1:
#   GET  /health   -> 200 {"ok":true,"app":"clone-studio-preview-bridge",
#                          "version":2,"capabilities":["preview","verify",
#                          "telemetry","manifest"]}
#   POST /preview  -> nhan JSON {"files":[{"path":"index.html","base64":"..."}]}
#                     ghi file vao current\, tra {"ok":true,"url":...}
#                     va mo tab ban xem.
#   POST /verify   -> nhan JSON {"runId":"...","files":[...]} (ban xem
#                     da duoc app chen dau do do hanh vi), ghi vao
#                     verify\, mo tab /verify/?run=<runId>. Dau do
#                     trong trang do xong se POST telemetry ve day.
#   POST /telemetry-> nhan JSON {"runId":"...","telemetry":{...}},
#                     luu trong bo nho cua cau noi.
#   GET  /telemetry/<runId> -> 200 {"ok":true,"telemetry":{...}} khi
#                     dau do da bao ve; 404 {"ok":false} khi chua co.
#   POST /manifest -> nhan JSON {"url":"...","manifest":{...}} tu
#                     Chrome Companion, luu vao manifests.json.
#   GET  /manifest?url=<url-da-encode> -> 200 {"ok":true,"manifest":...}
#                     hoac 404 khi chua co manifest cho URL do.
#   GET  / , /<path>        -> phuc vu file trong current\
#   GET  /verify/ , /verify/<path> -> phuc vu file trong verify\
#
# Tuong thich Windows PowerShell 5.1 (khong dung cu phap pwsh 7).
# =====================================================================

$ErrorActionPreference = 'Stop'

$Port    = 4173
$BaseUrl = "http://127.0.0.1:$Port/"
$Root    = Join-Path $env:LOCALAPPDATA 'CloneStudioPreview\current'
$VerifyRoot = Join-Path $env:LOCALAPPDATA 'CloneStudioPreview\verify'
$ManifestFile = Join-Path $env:LOCALAPPDATA 'CloneStudioPreview\manifests.json'
$MaxPostBytes = 200MB

# Telemetry cua cac luot kiem chung, giu trong bo nho (mat khi tat
# cau noi — app luon lay ve ngay sau khi chay nen khong can luu dia).
$TelemetryStore = @{}

$MimeTypes = @{
    '.html' = 'text/html; charset=utf-8'
    '.htm'  = 'text/html; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.js'   = 'application/javascript; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.txt'  = 'text/plain; charset=utf-8'
    '.png'  = 'image/png'
    '.jpg'  = 'image/jpeg'
    '.jpeg' = 'image/jpeg'
    '.gif'  = 'image/gif'
    '.webp' = 'image/webp'
    '.svg'  = 'image/svg+xml'
    '.ico'  = 'image/x-icon'
    '.mp4'  = 'video/mp4'
    '.webm' = 'video/webm'
    '.mov'  = 'video/quicktime'
    '.m4v'  = 'video/mp4'
}

function Add-CorsHeaders($Response, $Request) {
    # Trang editor chay o origin cong khai (muse.ai) va goi xuong
    # bridge loopback nay. Chrome chan loi goi cong khai -> loopback
    # (CORS + Private Network Access) neu preflight thieu bat ky
    # header nao duoi day, nen cau noi PHAI:
    #   - phan hoi dung Origin cua nguoi goi (echo) thay vi "*"
    #     co dinh — mot so duong di cua Chrome xuong mang local
    #     khong chap nhan "*" cho preflight nay;
    #   - echo lai Access-Control-Request-Headers ma client xin
    #     (client gui header nao thi cho phep dung header do,
    #     khong chi Content-Type co dinh);
    #   - tra Access-Control-Allow-Private-Network: true khi
    #     preflight xin phep (Access-Control-Request-Private-Network).
    # Listener chi bind 127.0.0.1 nen echo Origin van an toan:
    # khong may nao khac cham toi duoc cong nay.
    $origin = $null
    $reqHeaders = $null
    $wantsPrivateNetwork = $false
    if ($null -ne $Request) {
        $origin = $Request.Headers['Origin']
        $reqHeaders = $Request.Headers['Access-Control-Request-Headers']
        $wantsPrivateNetwork = ($Request.Headers['Access-Control-Request-Private-Network'] -eq 'true')
    }
    if ($origin) {
        $Response.Headers.Add('Access-Control-Allow-Origin', $origin)
        $Response.Headers.Add('Vary', 'Origin, Access-Control-Request-Headers, Access-Control-Request-Private-Network')
    } else {
        $Response.Headers.Add('Access-Control-Allow-Origin', '*')
    }
    $Response.Headers.Add('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    if ($reqHeaders) {
        $Response.Headers.Add('Access-Control-Allow-Headers', $reqHeaders)
    } else {
        $Response.Headers.Add('Access-Control-Allow-Headers', 'Content-Type')
    }
    if ($wantsPrivateNetwork) {
        $Response.Headers.Add('Access-Control-Allow-Private-Network', 'true')
    }
}

function Send-Bytes($Response, $Request, [int]$Status, [string]$ContentType, [byte[]]$Bytes) {
    $Response.StatusCode = $Status
    if ($ContentType) { $Response.ContentType = $ContentType }
    Add-CorsHeaders $Response $Request
    $Response.ContentLength64 = $Bytes.Length
    if ($Bytes.Length -gt 0) {
        $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
    }
    $Response.OutputStream.Close()
}

function Send-Json($Response, $Request, [int]$Status, [string]$Json) {
    $bytes = [Text.Encoding]::UTF8.GetBytes($Json)
    Send-Bytes $Response $Request $Status 'application/json; charset=utf-8' $bytes
}

function Read-BodyText($Request) {
    $reader = New-Object IO.StreamReader($Request.InputStream, [Text.Encoding]::UTF8)
    $text = $reader.ReadToEnd()
    $reader.Close()
    return $text
}

# Ghi mot goi file (mang {path, base64}) vao thu muc dich, sau khi
# kiem tra MOI duong dan: chan path traversal (".."), duong dan
# tuyet doi, o dia. Tra $true khi hop le va da ghi xong.
function Write-FilePackage($Payload, [string]$DestRoot) {
    $items = @()
    foreach ($f in $Payload.files) {
        $rel = ([string]$f.path) -replace '/', '\'
        if ($rel -match '\.\.' -or [IO.Path]::IsPathRooted($rel) -or $rel.Contains(':')) {
            return $false
        }
        $items += ,@($rel, [string]$f.base64)
    }
    if (Test-Path $DestRoot) { Remove-Item $DestRoot -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $DestRoot | Out-Null
    foreach ($item in $items) {
        $full = Join-Path $DestRoot $item[0]
        $parent = Split-Path $full -Parent
        if (-not (Test-Path $parent)) {
            New-Item -ItemType Directory -Force -Path $parent | Out-Null
        }
        [IO.File]::WriteAllBytes($full, [Convert]::FromBase64String($item[1]))
    }
    return $true
}

# Phuc vu mot file tinh tu thu muc goc cho truoc, kem chan traversal.
function Send-StaticFile($Response, $Request, [string]$ServeRoot, [string]$RelPath) {
    $rel = $RelPath
    if ($rel -eq '') { $rel = 'index.html' }
    $rootFull   = [IO.Path]::GetFullPath($ServeRoot)
    $targetFull = [IO.Path]::GetFullPath((Join-Path $ServeRoot $rel))
    if (-not $targetFull.StartsWith($rootFull, [StringComparison]::OrdinalIgnoreCase)) {
        Send-Json $Response $Request 403 '{"ok":false,"error":"forbidden"}'
        return
    }
    if (-not (Test-Path $targetFull -PathType Leaf)) {
        Send-Json $Response $Request 404 '{"ok":false,"error":"not_found"}'
        return
    }
    $ext  = [IO.Path]::GetExtension($targetFull).ToLowerInvariant()
    $mime = $MimeTypes[$ext]
    if (-not $mime) { $mime = 'application/octet-stream' }
    $bytes = [IO.File]::ReadAllBytes($targetFull)
    Send-Bytes $Response $Request 200 $mime $bytes
}

# Doc query string (?a=1&b=2) thanh hashtable — tu parse de khong
# phu thuoc System.Web tren PowerShell 5.1.
function Parse-Query([string]$Query) {
    $out = @{}
    if (-not $Query) { return $out }
    $q = $Query.TrimStart('?')
    foreach ($pair in $q.Split('&')) {
        if (-not $pair) { continue }
        $kv = $pair.Split('=', 2)
        $key = [Uri]::UnescapeDataString($kv[0])
        $val = ''
        if ($kv.Length -gt 1) { $val = [Uri]::UnescapeDataString($kv[1]) }
        $out[$key] = $val
    }
    return $out
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($BaseUrl)
try {
    $listener.Start()
} catch {
    Write-Host "Khong mo duoc cong $Port — co the cau noi dang chay san o mot cua so khac."
    Write-Host "Neu day la lan chay dau va van loi, hay mo CMD (quyen Admin) roi chay:"
    Write-Host "  netsh http add urlacl url=$BaseUrl user=%USERNAME%"
    Write-Host "Chi tiet loi: $($_.Exception.Message)"
    exit 1
}

Write-Host "Cau noi Local Preview v2 dang chay o http://127.0.0.1:4173 — de nguyen cua so nay khi dung. Dong cua so de tat."
Write-Host "Thu muc luu ban xem: $Root"
Write-Host "Thu muc luu ban kiem chung: $VerifyRoot"

while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
        $method = $req.HttpMethod
        $path   = $req.Url.AbsolutePath

        if ($method -eq 'OPTIONS') {
            # Preflight cua trinh duyet (CORS + Private Network
            # Access): tra 204 ngay, kem du header theo dung yeu
            # cau cua request (xem Add-CorsHeaders).
            $res.StatusCode = 204
            Add-CorsHeaders $res $req
            $res.ContentLength64 = 0
            $res.OutputStream.Close()
            continue
        }

        if ($method -eq 'GET' -and $path -eq '/health') {
            Send-Json $res $req 200 '{"ok":true,"app":"clone-studio-preview-bridge","version":2,"capabilities":["preview","verify","telemetry","manifest"]}'
            continue
        }

        if ($method -eq 'POST' -and ($path -eq '/preview' -or $path -eq '/verify')) {
            if ($req.ContentLength64 -gt $MaxPostBytes) {
                Send-Json $res $req 413 '{"ok":false,"error":"payload_too_large"}'
                continue
            }
            $bodyText = Read-BodyText $req
            if ([Text.Encoding]::UTF8.GetByteCount($bodyText) -gt $MaxPostBytes) {
                Send-Json $res $req 413 '{"ok":false,"error":"payload_too_large"}'
                continue
            }
            $payload = $bodyText | ConvertFrom-Json
            $isVerify = ($path -eq '/verify')
            $dest = $Root
            if ($isVerify) { $dest = $VerifyRoot }
            if (-not (Write-FilePackage $payload $dest)) {
                Send-Json $res $req 400 '{"ok":false,"error":"invalid_path"}'
                continue
            }
            if ($isVerify) {
                $runId = [string]$payload.runId
                $openUrl = $BaseUrl + 'verify/?run=' + [Uri]::EscapeDataString($runId)
                Write-Host "Da nhan goi kiem chung (run $runId) — dang mo tab kiem chung trong trinh duyet..."
                Send-Json $res $req 200 ('{"ok":true,"url":"' + $openUrl + '"}')
                Start-Process $openUrl
            } else {
                Write-Host "Da nhan ban xem moi — dang mo tab trong trinh duyet..."
                Send-Json $res $req 200 ('{"ok":true,"url":"' + $BaseUrl + '"}')
                Start-Process $BaseUrl
            }
            continue
        }

        if ($method -eq 'POST' -and $path -eq '/telemetry') {
            $bodyText = Read-BodyText $req
            if ([Text.Encoding]::UTF8.GetByteCount($bodyText) -gt 5MB) {
                Send-Json $res $req 413 '{"ok":false,"error":"payload_too_large"}'
                continue
            }
            $payload = $bodyText | ConvertFrom-Json
            $runId = [string]$payload.runId
            if (-not $runId) {
                Send-Json $res $req 400 '{"ok":false,"error":"missing_run_id"}'
                continue
            }
            $TelemetryStore[$runId] = $payload.telemetry
            Write-Host "Da nhan telemetry kiem chung (run $runId)."
            Send-Json $res $req 200 '{"ok":true}'
            continue
        }

        if ($method -eq 'GET' -and $path -like '/telemetry/*') {
            $runId = [Uri]::UnescapeDataString($path.Substring('/telemetry/'.Length))
            if ($TelemetryStore.ContainsKey($runId)) {
                $teleJson = $TelemetryStore[$runId] | ConvertTo-Json -Depth 32 -Compress
                Send-Json $res $req 200 ('{"ok":true,"runId":"' + $runId + '","telemetry":' + $teleJson + '}')
            } else {
                Send-Json $res $req 404 '{"ok":false,"error":"pending"}'
            }
            continue
        }

        if ($method -eq 'POST' -and $path -eq '/manifest') {
            $bodyText = Read-BodyText $req
            if ([Text.Encoding]::UTF8.GetByteCount($bodyText) -gt 5MB) {
                Send-Json $res $req 413 '{"ok":false,"error":"payload_too_large"}'
                continue
            }
            $payload = $bodyText | ConvertFrom-Json
            $mUrl = [string]$payload.url
            if (-not $mUrl -or $null -eq $payload.manifest) {
                Send-Json $res $req 400 '{"ok":false,"error":"missing_url_or_manifest"}'
                continue
            }
            $store = @{}
            if (Test-Path $ManifestFile) {
                try {
                    $existing = [IO.File]::ReadAllText($ManifestFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
                    foreach ($prop in $existing.PSObject.Properties) {
                        $store[$prop.Name] = $prop.Value
                    }
                } catch { }
            }
            $store[$mUrl] = $payload.manifest
            $dir = Split-Path $ManifestFile -Parent
            if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
            $json = $store | ConvertTo-Json -Depth 32
            [IO.File]::WriteAllBytes($ManifestFile, [Text.Encoding]::UTF8.GetBytes($json))
            Write-Host "Da nhan Source Behavior Manifest cho: $mUrl"
            Send-Json $res $req 200 '{"ok":true}'
            continue
        }

        if ($method -eq 'GET' -and $path -eq '/manifest') {
            $query = Parse-Query $req.Url.Query
            $mUrl = $query['url']
            $found = $null
            if ($mUrl -and (Test-Path $ManifestFile)) {
                try {
                    $existing = [IO.File]::ReadAllText($ManifestFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
                    $prop = $existing.PSObject.Properties[$mUrl]
                    if ($prop) { $found = $prop.Value }
                } catch { }
            }
            if ($null -ne $found) {
                $manJson = $found | ConvertTo-Json -Depth 32 -Compress
                Send-Json $res $req 200 ('{"ok":true,"manifest":' + $manJson + '}')
            } else {
                Send-Json $res $req 404 '{"ok":false,"error":"no_manifest"}'
            }
            continue
        }

        if ($method -eq 'GET' -and ($path -eq '/verify' -or $path -like '/verify/*')) {
            $rel = [Uri]::UnescapeDataString($path).TrimStart('/') -replace '/', '\'
            if ($rel -eq 'verify') { $rel = '' } else { $rel = $rel.Substring('verify\'.Length) }
            Send-StaticFile $res $req $VerifyRoot $rel
            continue
        }

        if ($method -eq 'GET') {
            $rel = [Uri]::UnescapeDataString($path).TrimStart('/') -replace '/', '\'
            Send-StaticFile $res $req $Root $rel
            continue
        }

        Send-Json $res $req 405 '{"ok":false,"error":"method_not_allowed"}'
    } catch {
        Write-Host "Loi xu ly request: $($_.Exception.Message)"
        try { Send-Json $res $req 500 '{"ok":false,"error":"internal"}' } catch { }
    }
}
