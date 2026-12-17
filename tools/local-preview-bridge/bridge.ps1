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
#                     verify\<runId>\ (MOI RUN MOT THU MUC — v2.8,
#                     Build 54 A4: truoc day moi run ghi de len mot
#                     thu muc verify\ duy nhat nen moi tab ?run=
#                     deu thay goi cua run cuoi), mo tab
#                     /verify/<runId>/. Dau do trong trang do xong
#                     se POST telemetry ve day.
#   POST /telemetry-> nhan JSON {"runId":"...","telemetry":{...}},
#                     luu trong bo nho cua cau noi.
#   GET  /telemetry/<runId> -> 200 {"ok":true,"telemetry":{...}} khi
#                     dau do da bao ve; 404 {"ok":false} khi chua co.
#   POST /manifest -> nhan JSON {"url":"...","manifest":{...}} tu
#                     Chrome Companion, luu vao manifests.json.
#   GET  /manifest?url=<url-da-encode> -> 200 {"ok":true,"manifest":...}
#                     hoac 404 khi chua co manifest cho URL do.
#   GET  / , /<path>        -> phuc vu file trong current\
#   GET  /verify/<runId>/<path> -> phuc vu file trong
#                     verify\<runId>\ (dung goi cua run do; run
#                     khong ton tai -> 404 unknown_verify_run,
#                     KHONG bao gio phuc vu goi cua run khac).
#                     GET /verify/?run=<runId> (link cu) -> 302
#                     sang /verify/<runId>/.
#
# v2.3 (2026-12-02) Cache-Control: no-store tren moi response (Reset Directive 1/4).
# v2.5 (2026-12-03, Build 46) /manifest route cap raised to
#   the vault contract's 64MB (2.0 manifests outgrew 5MB).
# v2.4 (2026-12-03, Build 43 amendment Q2) Stage-3 harness:
#   GET /__stage3-harness/<draftId>?vw=<W>&vh=<H> -> trang
#                     harness cung origin, nhung iframe
#                     /draft/<draftId> o dung kich thuoc
#                     viewport da ghi trong Vault (khong scale
#                     toan hoc — iframe dung W x H that).
#   GET /draft/<draftId>[/<path>] -> phuc vu goi verify hien
#                     tai (VerifyRoot) duoi ten draft — runner
#                     cua Companion do truc tiep trong iframe
#                     (cung origin, khong CORS/CSP).
# v2.2 (2026-11-30) them CANVAS (Loi A — canvas song tren trang
# cau noi, app chi la control plane):
#   POST /canvas   -> nhu /preview nhung ghi vao canvas\ va mo
#                     tab /canvas/ chi khi payload co openTab=true.
#   Session kind "canvas" -> commit ghi vao canvas\, mo tab chi
#                     khi session start co openTab=true (day lai
#                     khi sua KHONG spam tab — trang canvas dang
#                     mo tu poll state va nap lai ban moi).
#   GET  /canvas/ , /canvas/<path> -> phuc vu file trong canvas\
#   POST /canvas-event {canvasId, event} -> day su kien cua
#                     overlay (ready / select / heartbeat) vao
#                     vong dem trong bo nho, tra {ok, seq}.
#   GET  /canvas-events/<canvasId>?since=<seq> -> cac su kien
#                     sau seq (tab app poll qua relay Companion).
#   POST /canvas-state {canvasId, state} -> tab app cong bo
#                     trang thai dieu khien (version goi canvas,
#                     device, module dang chon, focusNonce).
#   GET  /canvas-state/<canvasId> -> trang thai moi nhat hoac
#                     404; overlay tren trang canvas poll truc
#                     tiep (cung origin) de nap lai khi version
#                     doi va to outline theo lua chon cua app.
#
# Tuong thich Windows PowerShell 5.1 (khong dung cu phap pwsh 7).
# =====================================================================

param(
  [int]$Port = 4173
)

$ErrorActionPreference = 'Stop'

$BaseUrl = "http://127.0.0.1:$Port/"
$Root    = Join-Path $env:LOCALAPPDATA 'CloneStudioPreview\current'
$VerifyRoot = Join-Path $env:LOCALAPPDATA 'CloneStudioPreview\verify'
# v2.8 (Build 54, A4): run verify gan nhat da nhan goi — route
# /draft/<draftId> phuc vu goi cua run nay (dung nghia "goi
# verify hien tai" cua runner, nhung gio theo dung run).
$LastVerifyRunId = $null
$CanvasRoot = Join-Path $env:LOCALAPPDATA 'CloneStudioPreview\canvas'
$ManifestFile = Join-Path $env:LOCALAPPDATA 'CloneStudioPreview\manifests.json'
$MaxPostBytes = 200MB

# Telemetry cua cac luot kiem chung, giu trong bo nho (mat khi tat
# cau noi — app luon lay ve ngay sau khi chay nen khong can luu dia).
$TelemetryStore = @{}

# Kenh canvas (v2.2): su kien overlay + trang thai dieu khien,
# giu trong bo nho nhu telemetry. Moi canvasId co mot vong dem
# su kien rieng danh so seq tang dan; chi giu 200 su kien gan
# nhat (tab app poll lien tuc nen khong can dai hon).
$CanvasEventStore = @{}
$CanvasEventSeq = @{}
$CanvasStateStore = @{}

# Upload theo SESSION (2026-11-28): app trong vo muse.ai bi CSP
# chan fetch truc tiep, nen goi lon (verify/preview) di qua
# service worker cua Chrome Companion theo tung chunk nho:
#   POST /session/<id>/start  {kind:"verify"|"preview", runId,
#     chunks:[{seq,path,offset,size}]} — khai bao ke hoach chunk.
#   POST /session/<id>/chunk  {seq, base64} — ghi chunk THANG
#     xuong dia, ack CHI SAU khi ghi xong; ghi lai cung seq la
#     an toan (idempotent — de lai dung file .part do).
#   GET  /session/<id>/status -> {ok, received:[seq...]} de
#     client resume tu seq cuoi da ack khi duong truyen dut.
#   POST /session/<id>/commit — du chunk thi ghep file vao
#     verify\ hoac current\ (theo kind) va mo tab nhu /verify,
#     /preview; thieu chunk thi 409 kem danh sach seq thieu.
# Trang thai session giu trong bo nho; chunk nam o
#   %LOCALAPPDATA%\CloneStudioPreview\sessions\<id>\
$SessionRoot  = Join-Path $env:LOCALAPPDATA 'CloneStudioPreview\sessions'
$SessionStore = @{}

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
    # Cache-Control: no-store (Reset Directive 1/4): a cached
    # package must never masquerade as the current build — the
    # browser re-fetches every bridge response, every time.
    try { $Response.Headers.Add('Cache-Control', 'no-store') } catch {}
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

# Kiem tra duong dan tuong doi an toan (cung quy tac voi
# Write-FilePackage): chan "..", duong dan tuyet doi, o dia.
function Test-SafeRelPath([string]$Rel) {
    if (-not $Rel) { return $false }
    if ($Rel -match '\.\.' -or [IO.Path]::IsPathRooted($Rel) -or $Rel.Contains(':')) {
        return $false
    }
    return $true
}

# Phuc vu mot file tinh tu thu muc goc cho truoc, kem chan traversal.
function Send-StaticFile($Response, $Request, [string]$ServeRoot, [string]$RelPath) {
    $rel = $RelPath
    # Strip query string from relative path
    if ($rel -match '\?') { $rel = $rel.Split('?')[0] }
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
    # Build 50 (CloudSole C1): HTTP Range support. Without it
    # Chromium cannot seek/buffer <video> media served here —
    # the verify probe's autoplay videos stalled at ~1.3s on
    # CloudSole twice (reports 144 + 147). A single-range
    # request gets 206 + Content-Range; everything advertises
    # Accept-Ranges.
    $range = $null
    try { $range = $Request.Headers["Range"] } catch {}
    if ($range -and $range -match '^bytes=(\d*)-(\d*)$') {
        $total = $bytes.Length
        $start = 0
        $end = $total - 1
        if ($Matches[1] -ne '') { $start = [int64]$Matches[1] }
        if ($Matches[2] -ne '') { $end = [int64]$Matches[2] }
        if ($Matches[1] -eq '' -and $Matches[2] -ne '') {
            $suffix = [int64]$Matches[2]
            $start = [Math]::Max(0, $total - $suffix)
            $end = $total - 1
        }
        if ($start -lt 0) { $start = 0 }
        if ($end -ge $total) { $end = $total - 1 }
        if ($start -le $end -and $total -gt 0) {
            $len = $end - $start + 1
            $slice = New-Object byte[] $len
            [Array]::Copy($bytes, $start, $slice, 0, $len)
            try { $Response.Headers["Accept-Ranges"] = "bytes" } catch {}
            try { $Response.Headers["Content-Range"] = "bytes $start-$end/$total" } catch {}
            Send-Bytes $Response $Request 206 $mime $slice
            return
        }
    }
    try { $Response.Headers["Accept-Ranges"] = "bytes" } catch {}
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

Write-Host "Cau noi Local Preview v2.8 dang chay o http://127.0.0.1:4173 — de nguyen cua so nay khi dung. Dong cua so de tat."
Write-Host "Thu muc luu ban xem: $Root"
Write-Host "Thu muc luu ban kiem chung: $VerifyRoot"
Write-Host "Thu muc luu canvas: $CanvasRoot"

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
            Send-Json $res $req 200 '{"ok":true,"app":"clone-studio-preview-bridge","version":2,"release":"2.8","capabilities":["preview","verify","telemetry","manifest","canvas"]}'
            continue
        }

        # Chrome tu xin /favicon.ico cho moi tab (ke ca tab verify);
        # khong phuc vu thi thanh 404 va buoc dem request hong cua
        # dau do tinh ca request nay (dung chuan do, khong noi loc —
        # sua o nguon phat sinh). Tra 200 voi mot icon PNG 1x1 trong
        # suot nhung san.
        if ($method -eq 'GET' -and $path -eq '/favicon.ico') {
            $iconBytes = [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==')
            Send-Bytes $res $req 200 'image/png' $iconBytes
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
            if ($isVerify) {
                $runId = [string]$payload.runId
                if ($runId -notmatch '^[A-Za-z0-9_-]+$') {
                    Send-Json $res $req 400 '{"ok":false,"error":"bad_run_id"}'
                    continue
                }
                $dest = Join-Path $VerifyRoot $runId
            }
            if (-not (Write-FilePackage $payload $dest)) {
                Send-Json $res $req 400 '{"ok":false,"error":"invalid_path"}'
                continue
            }
            if ($isVerify) {
                $script:LastVerifyRunId = $runId
                $openUrl = $BaseUrl + 'verify/' + [Uri]::EscapeDataString($runId) + '/'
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

        if ($method -eq 'POST' -and $path -eq '/canvas') {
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
            if (-not (Write-FilePackage $payload $CanvasRoot)) {
                Send-Json $res $req 400 '{"ok":false,"error":"invalid_path"}'
                continue
            }
            $openUrl = $BaseUrl + 'canvas/'
            Send-Json $res $req 200 ('{"ok":true,"url":"' + $openUrl + '"}')
            if ($payload.openTab -eq $true) {
                Write-Host "Da nhan goi canvas — dang mo tab canvas trong trinh duyet..."
                Start-Process $openUrl
            } else {
                Write-Host "Da nhan goi canvas (khong mo tab — trang canvas dang mo se tu nap lai)."
            }
            continue
        }

        if ($method -eq 'POST' -and $path -eq '/canvas-event') {
            $bodyText = Read-BodyText $req
            if ([Text.Encoding]::UTF8.GetByteCount($bodyText) -gt 1MB) {
                Send-Json $res $req 413 '{"ok":false,"error":"payload_too_large"}'
                continue
            }
            $payload = $bodyText | ConvertFrom-Json
            $canvasId = [string]$payload.canvasId
            if ($canvasId -notmatch '^[A-Za-z0-9-]{1,64}$' -or $null -eq $payload.event) {
                Send-Json $res $req 400 '{"ok":false,"error":"bad_canvas_event"}'
                continue
            }
            if (-not $CanvasEventStore.ContainsKey($canvasId)) {
                $CanvasEventStore[$canvasId] = New-Object System.Collections.ArrayList
                $CanvasEventSeq[$canvasId] = 0
            }
            $CanvasEventSeq[$canvasId] = [int]$CanvasEventSeq[$canvasId] + 1
            $seq = [int]$CanvasEventSeq[$canvasId]
            $list = $CanvasEventStore[$canvasId]
            [void]$list.Add(@{ seq = $seq; event = $payload.event })
            while ($list.Count -gt 200) { $list.RemoveAt(0) }
            Send-Json $res $req 200 ('{"ok":true,"seq":' + $seq + '}')
            continue
        }

        if ($method -eq 'GET' -and $path -like '/canvas-events/*') {
            $canvasId = [Uri]::UnescapeDataString($path.Substring('/canvas-events/'.Length))
            if ($canvasId -notmatch '^[A-Za-z0-9-]{1,64}$') {
                Send-Json $res $req 400 '{"ok":false,"error":"bad_canvas_id"}'
                continue
            }
            $query = Parse-Query $req.Url.Query
            $since = 0
            if ($query['since']) { $since = [int]$query['since'] }
            $lastSeq = 0
            if ($CanvasEventSeq.ContainsKey($canvasId)) { $lastSeq = [int]$CanvasEventSeq[$canvasId] }
            $events = @()
            if ($CanvasEventStore.ContainsKey($canvasId)) {
                foreach ($item in $CanvasEventStore[$canvasId]) {
                    if ([int]$item.seq -gt $since) { $events += $item }
                }
            }
            $eventsJson = $events | ConvertTo-Json -Depth 32 -Compress
            if (-not $eventsJson) { $eventsJson = '[]' }
            Send-Json $res $req 200 ('{"ok":true,"canvasId":"' + $canvasId + '","lastSeq":' + $lastSeq + ',"events":' + $eventsJson + '}')
            continue
        }

        if ($method -eq 'POST' -and $path -eq '/canvas-state') {
            $bodyText = Read-BodyText $req
            if ([Text.Encoding]::UTF8.GetByteCount($bodyText) -gt 1MB) {
                Send-Json $res $req 413 '{"ok":false,"error":"payload_too_large"}'
                continue
            }
            $payload = $bodyText | ConvertFrom-Json
            $canvasId = [string]$payload.canvasId
            if ($canvasId -notmatch '^[A-Za-z0-9-]{1,64}$' -or $null -eq $payload.state) {
                Send-Json $res $req 400 '{"ok":false,"error":"bad_canvas_state"}'
                continue
            }
            $CanvasStateStore[$canvasId] = $payload.state
            Send-Json $res $req 200 '{"ok":true}'
            continue
        }

        if ($method -eq 'GET' -and $path -like '/canvas-state/*') {
            $canvasId = [Uri]::UnescapeDataString($path.Substring('/canvas-state/'.Length))
            if ($canvasId -notmatch '^[A-Za-z0-9-]{1,64}$') {
                Send-Json $res $req 400 '{"ok":false,"error":"bad_canvas_id"}'
                continue
            }
            if ($CanvasStateStore.ContainsKey($canvasId)) {
                $stateJson = $CanvasStateStore[$canvasId] | ConvertTo-Json -Depth 32 -Compress
                Send-Json $res $req 200 ('{"ok":true,"canvasId":"' + $canvasId + '","state":' + $stateJson + '}')
            } else {
                Send-Json $res $req 404 '{"ok":false,"error":"no_state"}'
            }
            continue
        }

        if ($method -eq 'POST' -and $path -eq '/manifest') {
            $bodyText = Read-BodyText $req
            # Vault contract (Build 46): MANIFEST_POST_MAX_BYTES
            # = 64,000,000 (client/src/vault-contract.ts) - a 2.0
            # manifest (HTML 16M + CSS 7.2M + JSON 2M + geometry)
            # outgrew this route's 1.x-era 5MB.
            if ([Text.Encoding]::UTF8.GetByteCount($bodyText) -gt 67108864) {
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
                    if ($null -eq $found) {
                        # Build 50 (B50-A1): a capture posted
                        # under the tab's final URL (locale
                        # prefix, tracking params, trailing
                        # slash) must still answer a lookup by
                        # the canonical URL — compare with
                        # scheme/host lowercased and query,
                        # hash and trailing slash stripped;
                        # serve only an UNAMBIGUOUS match.
                        $norm = {
                            param($u)
                            $t = ([string]$u).Split('#')[0].Split('?')[0].TrimEnd('/')
                            return $t.ToLowerInvariant()
                        }
                        $want = & $norm $mUrl
                        $hits = @()
                        foreach ($kp in $existing.PSObject.Properties) {
                            if ((& $norm $kp.Name) -eq $want) { $hits += $kp.Value }
                        }
                        if ($hits.Count -eq 1) { $found = $hits[0] }
                    }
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

        if ($path -like '/session/*') {
            $seg = $path.Split('/')
            $sessionId = ''
            $action = ''
            if ($seg.Length -eq 4) { $sessionId = $seg[2]; $action = $seg[3] }
            if ($sessionId -notmatch '^[A-Za-z0-9-]{1,64}$') {
                Send-Json $res $req 400 '{"ok":false,"error":"bad_session_id"}'
                continue
            }
            $staging = Join-Path $SessionRoot $sessionId

            if ($method -eq 'POST' -and $action -eq 'start') {
                $bodyText = Read-BodyText $req
                if ([Text.Encoding]::UTF8.GetByteCount($bodyText) -gt 5MB) {
                    Send-Json $res $req 413 '{"ok":false,"error":"payload_too_large"}'
                    continue
                }
                $payload = $bodyText | ConvertFrom-Json
                $kind = [string]$payload.kind
                if ($kind -ne 'verify' -and $kind -ne 'preview' -and $kind -ne 'canvas') {
                    Send-Json $res $req 400 '{"ok":false,"error":"bad_kind"}'
                    continue
                }
                $plan = @{}
                $planValid = $true
                foreach ($c in @($payload.chunks)) {
                    $seq = [int]$c.seq
                    $rel = ([string]$c.path) -replace '/', '\'
                    if ($seq -lt 0 -or $plan.ContainsKey($seq) -or -not (Test-SafeRelPath $rel)) {
                        $planValid = $false
                        break
                    }
                    $plan[$seq] = @{ Path = $rel; Offset = [long]$c.offset; Size = [long]$c.size }
                }
                if (-not $planValid) {
                    Send-Json $res $req 400 '{"ok":false,"error":"bad_chunk_plan"}'
                    continue
                }
                if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
                New-Item -ItemType Directory -Force -Path $staging | Out-Null
                $SessionStore[$sessionId] = @{
                    Kind = $kind; RunId = [string]$payload.runId
                    OpenTab = ($payload.openTab -eq $true)
                    Plan = $plan; Received = @{}
                }
                Write-Host "Da mo session upload $sessionId ($kind, $($plan.Count) chunk)."
                Send-Json $res $req 200 '{"ok":true,"received":[]}'
                continue
            }

            if ($method -eq 'POST' -and $action -eq 'chunk') {
                if (-not $SessionStore.ContainsKey($sessionId)) {
                    Send-Json $res $req 404 '{"ok":false,"error":"unknown_session"}'
                    continue
                }
                $bodyText = Read-BodyText $req
                if ([Text.Encoding]::UTF8.GetByteCount($bodyText) -gt 5MB) {
                    Send-Json $res $req 413 '{"ok":false,"error":"payload_too_large"}'
                    continue
                }
                $payload = $bodyText | ConvertFrom-Json
                $session = $SessionStore[$sessionId]
                $seq = [int]$payload.seq
                if (-not $session.Plan.ContainsKey($seq)) {
                    Send-Json $res $req 400 '{"ok":false,"error":"unknown_seq"}'
                    continue
                }
                $bytes = [Convert]::FromBase64String([string]$payload.base64)
                if ($bytes.Length -ne $session.Plan[$seq].Size) {
                    Send-Json $res $req 400 '{"ok":false,"error":"size_mismatch"}'
                    continue
                }
                # Ghi thang xuong dia; ack chi tra SAU khi ghi xong.
                # Gui lai cung seq = ghi de dung file .part do
                # (idempotent), nen duong truyen dut giua chung thi
                # client resume duoc tu trang thai /status.
                [IO.File]::WriteAllBytes((Join-Path $staging ($seq.ToString() + '.part')), $bytes)
                $session.Received[$seq] = $true
                Send-Json $res $req 200 ('{"ok":true,"seq":' + $seq + ',"receivedCount":' + $session.Received.Count + '}')
                continue
            }

            if ($method -eq 'GET' -and $action -eq 'status') {
                if (-not $SessionStore.ContainsKey($sessionId)) {
                    Send-Json $res $req 404 '{"ok":false,"error":"unknown_session"}'
                    continue
                }
                $seqs = @($SessionStore[$sessionId].Received.Keys | Sort-Object)
                Send-Json $res $req 200 ('{"ok":true,"received":[' + ($seqs -join ',') + ']}')
                continue
            }

            if ($method -eq 'POST' -and $action -eq 'commit') {
                if (-not $SessionStore.ContainsKey($sessionId)) {
                    Send-Json $res $req 404 '{"ok":false,"error":"unknown_session"}'
                    continue
                }
                $session = $SessionStore[$sessionId]
                $missing = @()
                foreach ($seq in $session.Plan.Keys) {
                    if (-not $session.Received.ContainsKey($seq)) { $missing += $seq }
                }
                if ($missing.Count -gt 0) {
                    $missing = @($missing | Sort-Object)
                    Send-Json $res $req 409 ('{"ok":false,"error":"incomplete","missing":[' + ($missing -join ',') + ']}')
                    continue
                }
                $dest = $Root
                if ($session.Kind -eq 'verify') {
                    if ([string]$session.RunId -notmatch '^[A-Za-z0-9_-]+$') {
                        Send-Json $res $req 400 '{"ok":false,"error":"bad_run_id"}'
                        continue
                    }
                    $dest = Join-Path $VerifyRoot ([string]$session.RunId)
                }
                if ($session.Kind -eq 'canvas') { $dest = $CanvasRoot }
                $byPath = @{}
                foreach ($seq in $session.Plan.Keys) {
                    $p = $session.Plan[$seq].Path
                    if (-not $byPath.ContainsKey($p)) { $byPath[$p] = @() }
                    $byPath[$p] += ,@($session.Plan[$seq].Offset, $seq)
                }
                if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
                New-Item -ItemType Directory -Force -Path $dest | Out-Null
                foreach ($p in $byPath.Keys) {
                    $full = Join-Path $dest $p
                    $parent = Split-Path $full -Parent
                    if (-not (Test-Path $parent)) {
                        New-Item -ItemType Directory -Force -Path $parent | Out-Null
                    }
                    $parts = @($byPath[$p] | Sort-Object { $_[0] })
                    $fs = [IO.File]::Create($full)
                    try {
                        foreach ($part in $parts) {
                            $b = [IO.File]::ReadAllBytes((Join-Path $staging ($part[1].ToString() + '.part')))
                            $fs.Write($b, 0, $b.Length)
                        }
                    } finally { $fs.Close() }
                }
                $SessionStore.Remove($sessionId)
                if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
                if ($session.Kind -eq 'canvas') {
                    $openUrl = $BaseUrl + 'canvas/'
                    Send-Json $res $req 200 ('{"ok":true,"url":"' + $openUrl + '"}')
                    if ($session.OpenTab) {
                        Write-Host "Session $sessionId da ghep xong (canvas) — dang mo tab canvas..."
                        Start-Process $openUrl
                    } else {
                        Write-Host "Session $sessionId da ghep xong (canvas) — trang canvas dang mo se tu nap lai."
                    }
                } elseif ($session.Kind -eq 'verify') {
                    $script:LastVerifyRunId = [string]$session.RunId
                    $openUrl = $BaseUrl + 'verify/' + [Uri]::EscapeDataString($session.RunId) + '/'
                    Write-Host "Session $sessionId da ghep xong (verify) — dang mo tab kiem chung..."
                    Send-Json $res $req 200 ('{"ok":true,"url":"' + $openUrl + '"}')
                    Start-Process $openUrl
                } else {
                    Write-Host "Session $sessionId da ghep xong (preview) — dang mo tab ban xem..."
                    Send-Json $res $req 200 ('{"ok":true,"url":"' + $BaseUrl + '"}')
                    Start-Process $BaseUrl
                }
                continue
            }

            Send-Json $res $req 404 '{"ok":false,"error":"unknown_session_action"}'
            continue
        }

        if ($method -eq 'GET' -and $path -like '/__stage3-harness/*') {
            $draftId = [Uri]::UnescapeDataString($path.Substring('/__stage3-harness/'.Length))
            if ($draftId -notmatch '^[A-Za-z0-9_-]+$') {
                Send-Json $res $req 400 '{"ok":false,"error":"bad_draft_id"}'
                continue
            }
            $vw = 1440; $vh = 900
            $qs = $req.Url.Query
            if ($qs -match '[?&]vw=(\d+)') { $vw = [int]$Matches[1] }
            if ($qs -match '[?&]vh=(\d+)') { $vh = [int]$Matches[1] }
            if ($vw -lt 320) { $vw = 320 }; if ($vw -gt 3840) { $vw = 3840 }
            if ($vh -lt 320) { $vh = 320 }; if ($vh -gt 2160) { $vh = 2160 }
            $harness = '<!doctype html><html><head><meta charset="utf-8"><title>Stage-3 harness</title><style>html,body{margin:0;padding:0;background:#fff}iframe{border:0;display:block}</style></head><body><iframe id="csp-stage3-frame" src="/draft/' + $draftId + '" width="' + $vw + '" height="' + $vh + '"></iframe></body></html>'
            Send-Bytes $res $req 200 'text/html; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes($harness))
            continue
        }

        if ($method -eq 'GET' -and $path -like '/draft/*') {
            $rest = [Uri]::UnescapeDataString($path.Substring('/draft/'.Length))
            $slash = $rest.IndexOf('/')
            $rel = ''
            if ($slash -ge 0) { $rel = $rest.Substring($slash + 1) -replace '/', '\' }
            if (-not $LastVerifyRunId) {
                Send-Json $res $req 404 '{"ok":false,"error":"no_verify_package"}'
                continue
            }
            Send-StaticFile $res $req (Join-Path $VerifyRoot $LastVerifyRunId) $rel
            continue
        }

        if ($method -eq 'GET' -and ($path -eq '/verify' -or $path -like '/verify/*')) {
            $rest = [Uri]::UnescapeDataString($path.Substring('/verify'.Length)).TrimStart('/')
            if ($rest -eq '') {
                # Link cu dang /verify/?run=<id>: chuyen sang
                # dang path de tai nguyen tuong doi (blobs/...)
                # giai quyet dung trong thu muc cua run.
                $qs = $req.Url.Query
                if ($qs -match '[?&]run=([A-Za-z0-9_-]+)') {
                    $res.StatusCode = 302
                    $res.Headers.Add('Location', ($BaseUrl + 'verify/' + $Matches[1] + '/'))
                    $res.Close()
                } else {
                    Send-Json $res $req 404 '{"ok":false,"error":"unknown_verify_run"}'
                }
                continue
            }
            $slash = $rest.IndexOf('/')
            $runSeg = if ($slash -ge 0) { $rest.Substring(0, $slash) } else { $rest }
            $rel = if ($slash -ge 0) { $rest.Substring($slash + 1) -replace '/', '\' } else { '' }
            if ($runSeg -notmatch '^[A-Za-z0-9_-]+$') {
                Send-Json $res $req 404 '{"ok":false,"error":"unknown_verify_run"}'
                continue
            }
            $runDir = Join-Path $VerifyRoot $runSeg
            if (-not (Test-Path $runDir -PathType Container)) {
                Send-Json $res $req 404 ('{"ok":false,"error":"unknown_verify_run","runId":"' + $runSeg + '"}')
                continue
            }
            Send-StaticFile $res $req $runDir $rel
            continue
        }

        if ($method -eq 'GET' -and ($path -eq '/canvas' -or $path -like '/canvas/*')) {
            $rel = [Uri]::UnescapeDataString($path).TrimStart('/') -replace '/', '\'
            if ($rel -eq 'canvas') { $rel = '' } else { $rel = $rel.Substring('canvas\'.Length) }
            Send-StaticFile $res $req $CanvasRoot $rel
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
