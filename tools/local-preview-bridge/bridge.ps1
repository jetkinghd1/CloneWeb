# =====================================================================
# Clone Studio Pro — Cau noi Local Preview (Local Preview Bridge)
#
# May chu HTTP cuc bo chi nghe o http://127.0.0.1:4173 tren may cua
# ban. Trinh sua Clone Studio Pro (chay tren muse.ai) gui ban xem
# clone toi day; cau noi ghi file xuong
#   %LOCALAPPDATA%\CloneStudioPreview\current\
# roi phuc vu lai qua HTTP that va tu mo tab trong trinh duyet —
# nho do Muse xem duoc ban clone trong Chrome cua ban du app bi
# chan o domain muse.ai.
#
# Hop dong (contract):
#   GET  /health   -> 200 {"ok":true,"app":"clone-studio-preview-bridge","version":1}
#   POST /preview  -> nhan JSON {"files":[{"path":"index.html","base64":"..."}, ...]}
#                     ghi file, tra 200 {"ok":true,"url":"http://127.0.0.1:4173/"}
#                     va mo URL do trong trinh duyet mac dinh.
#   GET  / , /<path> -> phuc vu file da luu, dung content-type.
#
# Tuong thich Windows PowerShell 5.1 (khong dung cu phap pwsh 7).
# =====================================================================

$ErrorActionPreference = 'Stop'

$Port    = 4173
$BaseUrl = "http://127.0.0.1:$Port/"
$Root    = Join-Path $env:LOCALAPPDATA 'CloneStudioPreview\current'
$MaxPostBytes = 200MB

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

function Add-CorsHeaders($Response) {
    # Trang editor chay o origin cong khai (muse.ai) va goi xuong
    # bridge loopback nay — quy tac Private Network Access cua
    # Chrome bat buoc header Access-Control-Allow-Private-Network
    # o preflight. Listener chi bind 127.0.0.1 nen origin "*" la an
    # toan trong truong hop nay: khong may nao khac cham toi duoc.
    $Response.Headers.Add('Access-Control-Allow-Origin', '*')
    $Response.Headers.Add('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    $Response.Headers.Add('Access-Control-Allow-Headers', 'Content-Type')
    $Response.Headers.Add('Access-Control-Allow-Private-Network', 'true')
}

function Send-Bytes($Response, [int]$Status, [string]$ContentType, [byte[]]$Bytes) {
    $Response.StatusCode = $Status
    if ($ContentType) { $Response.ContentType = $ContentType }
    Add-CorsHeaders $Response
    $Response.ContentLength64 = $Bytes.Length
    if ($Bytes.Length -gt 0) {
        $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
    }
    $Response.OutputStream.Close()
}

function Send-Json($Response, [int]$Status, [string]$Json) {
    $bytes = [Text.Encoding]::UTF8.GetBytes($Json)
    Send-Bytes $Response $Status 'application/json; charset=utf-8' $bytes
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

Write-Host "Cau noi Local Preview dang chay o http://127.0.0.1:4173 — de nguyen cua so nay khi dung. Dong cua so de tat."
Write-Host "Thu muc luu ban xem: $Root"

while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
        $method = $req.HttpMethod
        $path   = $req.Url.AbsolutePath

        if ($method -eq 'OPTIONS') {
            $res.StatusCode = 204
            Add-CorsHeaders $res
            $res.OutputStream.Close()
            continue
        }

        if ($method -eq 'GET' -and $path -eq '/health') {
            Send-Json $res 200 '{"ok":true,"app":"clone-studio-preview-bridge","version":1}'
            continue
        }

        if ($method -eq 'POST' -and $path -eq '/preview') {
            if ($req.ContentLength64 -gt $MaxPostBytes) {
                Send-Json $res 413 '{"ok":false,"error":"payload_too_large"}'
                continue
            }
            $reader = New-Object IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8)
            $bodyText = $reader.ReadToEnd()
            $reader.Close()
            if ([Text.Encoding]::UTF8.GetByteCount($bodyText) -gt $MaxPostBytes) {
                Send-Json $res 413 '{"ok":false,"error":"payload_too_large"}'
                continue
            }
            $payload = $bodyText | ConvertFrom-Json

            # Kiem tra MOI duong dan TRUOC khi xoa ban xem cu:
            # chan path traversal (".."), duong dan tuyet doi, o dia.
            $items = @()
            $valid = $true
            foreach ($f in $payload.files) {
                $rel = ([string]$f.path) -replace '/', '\'
                if ($rel -match '\.\.' -or [IO.Path]::IsPathRooted($rel) -or $rel.Contains(':')) {
                    $valid = $false
                    break
                }
                $items += ,@($rel, [string]$f.base64)
            }
            if (-not $valid) {
                Send-Json $res 400 '{"ok":false,"error":"invalid_path"}'
                continue
            }

            if (Test-Path $Root) { Remove-Item $Root -Recurse -Force }
            New-Item -ItemType Directory -Force -Path $Root | Out-Null
            foreach ($item in $items) {
                $full = Join-Path $Root $item[0]
                $parent = Split-Path $full -Parent
                if (-not (Test-Path $parent)) {
                    New-Item -ItemType Directory -Force -Path $parent | Out-Null
                }
                [IO.File]::WriteAllBytes($full, [Convert]::FromBase64String($item[1]))
            }
            Write-Host "Da nhan ban xem moi ($($items.Count) file) — dang mo tab trong trinh duyet..."
            Send-Json $res 200 ('{"ok":true,"url":"' + $BaseUrl + '"}')
            Start-Process $BaseUrl
            continue
        }

        if ($method -eq 'GET') {
            $rel = [Uri]::UnescapeDataString($path).TrimStart('/') -replace '/', '\'
            if ($rel -eq '') { $rel = 'index.html' }
            $rootFull   = [IO.Path]::GetFullPath($Root)
            $targetFull = [IO.Path]::GetFullPath((Join-Path $Root $rel))
            if (-not $targetFull.StartsWith($rootFull, [StringComparison]::OrdinalIgnoreCase)) {
                Send-Json $res 403 '{"ok":false,"error":"forbidden"}'
                continue
            }
            if (-not (Test-Path $targetFull -PathType Leaf)) {
                Send-Json $res 404 '{"ok":false,"error":"not_found"}'
                continue
            }
            $ext  = [IO.Path]::GetExtension($targetFull).ToLowerInvariant()
            $mime = $MimeTypes[$ext]
            if (-not $mime) { $mime = 'application/octet-stream' }
            # Doc ca file vao RAM: ban xem local nho (anh + vai video
            # ngan) nen khong can stream tung doan.
            $bytes = [IO.File]::ReadAllBytes($targetFull)
            Send-Bytes $res 200 $mime $bytes
            continue
        }

        Send-Json $res 405 '{"ok":false,"error":"method_not_allowed"}'
    } catch {
        Write-Host "Loi xu ly request: $($_.Exception.Message)"
        try { Send-Json $res 500 '{"ok":false,"error":"internal"}' } catch { }
    }
}
