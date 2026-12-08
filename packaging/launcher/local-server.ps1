# SlothTale v0.30.0 - Windows PowerShell 5.1, no installation required.
# Only serves the local app. Never receives or stores a model API key.
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}
$port = 18771
$hostAddress = '127.0.0.1'
$url = 'http://127.0.0.1:18771/'
$root = [System.IO.Path]::GetFullPath((Split-Path -Parent $MyInvocation.MyCommand.Path))
$html = Join-Path $root 'index.html'
$sandboxLoader = Join-Path $root 'sandbox-v026.html'

function Get-ByteHash([byte[]]$Bytes) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return ([System.BitConverter]::ToString($sha.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Open-Chat {
    try { Start-Process $url }
    catch {
        Write-Host '没有自动打开浏览器。请把下面的地址复制到浏览器地址栏：' -ForegroundColor Yellow
        Write-Host $url
    }
}

if (-not (Test-Path -LiteralPath $html -PathType Leaf)) {
    Write-Host '启动失败：没有找到 index.html。' -ForegroundColor Red
    Write-Host '请先把整个压缩包解压到一个文件夹，再双击 Start_Windows.bat。不要只把启动文件拖出来。'
    exit 1
}
try {
    # Keep a consistent snapshot: the served bytes and the version digest always agree.
    $htmlBytes = [System.IO.File]::ReadAllBytes($html)
    $contentHash = Get-ByteHash $htmlBytes
    $rootHash = Get-ByteHash ([System.Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))
} catch {
    Write-Host '启动失败：无法读取程序文件。' -ForegroundColor Red
    Write-Host '请将整个压缩包重新解压到可写的普通文件夹，例如“文档”，再启动。'
    Write-Host ('详细信息：' + $_.Exception.Message) -ForegroundColor DarkGray
    exit 1
}

# Read-only snapshot of plugins\plugins.json and the files it registers. Only names
# listed as a plugin's "file" are kept; a name is a plain file name (no folder part,
# no leading dot) and has to be a regular file inside the plugins folder. The
# /plugins/ route answers from this table only: no listing, no way out of the folder.
$pluginFiles = [System.Collections.Hashtable]::new([System.StringComparer]::Ordinal)
try {
    $pluginRoot = Join-Path $root 'plugins'
    $pluginList = Join-Path $pluginRoot 'plugins.json'
    if (Test-Path -LiteralPath $pluginList -PathType Leaf) {
        $pluginListBytes = [System.IO.File]::ReadAllBytes($pluginList)
        $pluginListText = [System.Text.Encoding]::UTF8.GetString($pluginListBytes).TrimStart([char]0xFEFF)
        foreach ($plugin in @(($pluginListText | ConvertFrom-Json).plugins)) {
            if ($null -eq $plugin -or -not ($plugin.file -is [string])) { continue }
            $pluginName = $plugin.file
            if ($pluginName -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$' -or $pluginName -ceq 'plugins.json') { continue }
            $pluginPath = Join-Path $pluginRoot $pluginName
            if (-not (Test-Path -LiteralPath $pluginPath -PathType Leaf)) { continue }
            if ((Get-Item -LiteralPath $pluginPath -Force).Attributes -band [System.IO.FileAttributes]::ReparsePoint) { continue }
            $pluginFiles[$pluginName] = [System.IO.File]::ReadAllBytes($pluginPath)
        }
        $pluginFiles['plugins.json'] = $pluginListBytes
    }
} catch {
    # No plugins folder, or a list that cannot be read: nothing is served from /plugins/.
    $pluginFiles = [System.Collections.Hashtable]::new([System.StringComparer]::Ordinal)
}

$versionInfo = [ordered]@{ app = 'mizuki-smallpack'; version = 'v0.30.0'; root_hash = $rootHash; content_hash = $contentHash }
$versionBytes = [System.Text.Encoding]::UTF8.GetBytes(($versionInfo | ConvertTo-Json -Compress))
$server = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Parse($hostAddress), $port)
try {
    $server.Start()
} catch {
    # A read-only probe distinguishes our matching instance from an older app or another program.
    $existing = $null
    $response = $null
    try {
        $request = [System.Net.HttpWebRequest]::Create($url + 'api/version')
        $request.Method = 'GET'
        $request.Proxy = $null
        $request.AllowAutoRedirect = $false
        $request.Timeout = 1800
        $request.ReadWriteTimeout = 1800
        $response = $request.GetResponse()
        $reader = [System.IO.StreamReader]::new($response.GetResponseStream(), [System.Text.Encoding]::UTF8)
        try { $existing = $reader.ReadToEnd() | ConvertFrom-Json }
        finally { $reader.Dispose() }
    } catch {} finally { if ($null -ne $response) { $response.Close() } }
    if ($null -ne $existing -and $existing.app -eq 'mizuki-smallpack' -and
        $existing.version -eq 'v0.30.0' -and $existing.root_hash -eq $rootHash -and
        $existing.content_hash -eq $contentHash) {
        Write-Host '树懒物语 SlothTale v0.30.0 已经在运行，正在打开已有页面。' -ForegroundColor Cyan
        Open-Chat
        exit 0
    }
    Write-Host '暂时无法启动：本地地址 127.0.0.1:18771 已被占用，或系统阻止了监听。' -ForegroundColor Red
    Write-Host '如果之前开过树懒物语或它的旧版本，请关闭旧版或另一个文件夹打开的黑色启动窗口，再双击这里的 Start_Windows.bat。'
    Write-Host '若找不到旧窗口，可以重启电脑后重试。请勿改端口；旧聊天保存在固定地址下。'
    Write-Host '程序没有关闭其他进程，也没有改动聊天记录。' -ForegroundColor DarkGray
    exit 1
}

Write-Host '树懒物语 SlothTale v0.30.0' -ForegroundColor Cyan
Write-Host ('已启动：' + $url)
Write-Host '这个窗口请保持打开。聊天结束后关闭窗口即可。'
Write-Host '只有这台电脑能访问本地页面；聊天数据仍保存在当前浏览器里。'
Open-Chat

# Browsers open spare connections ahead of time and often never use them. This
# server handles one request at a time, so it must not sit waiting on a connection
# that has sent nothing. New connections go into a waiting list; a connection is
# only read once its first bytes have arrived. One that closes or stays silent is
# dropped quietly: nothing went wrong and there is nothing to retry.
$waiting = New-Object System.Collections.ArrayList
$idleSeconds = 20
$maxWaiting = 64
try {
    while ($true) {
        while ($server.Pending()) {
            [void]$waiting.Add(@{ Client = $server.AcceptTcpClient(); Since = [DateTime]::UtcNow })
        }
        while ($waiting.Count -gt $maxWaiting) {
            try { $waiting[0].Client.Close() } catch {}
            $waiting.RemoveAt(0)
        }
        $client = $null
        for ($slot = 0; $slot -lt $waiting.Count; $slot++) {
            $entry = $waiting[$slot]
            $state = 'wait'
            try {
                if ($entry.Client.Available -gt 0) { $state = 'ready' }
                elseif ($entry.Client.Client.Poll(0, [System.Net.Sockets.SelectMode]::SelectRead)) {
                    # Readable with nothing to read means the browser closed it. Look again
                    # first: the request may have arrived between the two checks.
                    if ($entry.Client.Available -gt 0) { $state = 'ready' } else { $state = 'drop' }
                }
                elseif (([DateTime]::UtcNow - $entry.Since).TotalSeconds -gt $idleSeconds) { $state = 'drop' }
            } catch { $state = 'drop' }
            if ($state -eq 'wait') { continue }
            $waiting.RemoveAt($slot)
            if ($state -eq 'ready') { $client = $entry.Client; break }
            try { $entry.Client.Close() } catch {}
            $slot--
        }
        if ($null -eq $client) { Start-Sleep -Milliseconds 10; continue }
        try {
            $client.ReceiveTimeout = 5000
            $client.SendTimeout = 5000
            $stream = $client.GetStream()
            $reader = [System.IO.StreamReader]::new($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
            $line = $reader.ReadLine()
            if ($null -eq $line) { continue }
            if ($line.Length -gt 8192) { continue }
            $parts = $line.Split(' ')
            $requestHost = ''
            $completeHeaders = $false
            for ($i = 0; $i -lt 100; $i++) {
                $header = $reader.ReadLine()
                if ($null -eq $header) { break }
                if ($header -eq '') { $completeHeaders = $true; break }
                if ($header.Length -gt 8192) { break }
                if ($header.StartsWith('Host:', [System.StringComparison]::OrdinalIgnoreCase)) {
                    $requestHost = $header.Substring(5).Trim().ToLowerInvariant()
                }
            }
            $assetPolicy = ''
            $resourcePolicy = 'same-origin'
            $requestPath = if ($parts.Count -gt 1) { $parts[1].Split('?')[0] } else { '' }
            $code = '404 Not Found'
            $type = 'text/plain; charset=utf-8'
            $data = [System.Text.Encoding]::UTF8.GetBytes('没有这个页面。请打开 http://127.0.0.1:18771/ 。')
            if (-not $completeHeaders -or $parts.Count -lt 3 -or $requestHost -ne '127.0.0.1:18771') {
                $code = '400 Bad Request'
                $data = [System.Text.Encoding]::UTF8.GetBytes('请求地址不正确。请使用 http://127.0.0.1:18771/ 。')
            } elseif ($parts[0] -ne 'GET') {
                $code = '405 Method Not Allowed'
                $data = [System.Text.Encoding]::UTF8.GetBytes('本地服务器只用于打开页面，不接收聊天或 API Key。')
            } elseif ($parts[1] -eq '/' -or $parts[1] -eq '/index.html') {
                $data = $htmlBytes
                $code = '200 OK'
                $type = 'text/html; charset=utf-8'
            } elseif ($requestPath -eq '/sandbox-v026' -or $requestPath -eq '/sandbox-v026.html') {
                if (Test-Path -LiteralPath $sandboxLoader -PathType Leaf) {
                    $data = [System.IO.File]::ReadAllBytes($sandboxLoader)
                    $code = '200 OK'
                    $type = 'text/html; charset=utf-8'
                    $assetPolicy = "Connection-Allowlist: ()`r`nX-DNS-Prefetch-Control: off`r`n"
                    $resourcePolicy = 'cross-origin'
                }
            } elseif ($requestPath.StartsWith('/plugins/', [System.StringComparison]::Ordinal)) {
                $pluginName = $requestPath.Substring(9)
                if ($pluginFiles.ContainsKey($pluginName)) {
                    $data = $pluginFiles[$pluginName]
                    $code = '200 OK'
                    $type = if ($pluginName.EndsWith('.json', [System.StringComparison]::Ordinal)) { 'application/json; charset=utf-8' } elseif ($pluginName.EndsWith('.js', [System.StringComparison]::Ordinal)) { 'text/javascript; charset=utf-8' } else { 'application/octet-stream' }
                }
            } elseif ($parts[1] -eq '/api/version') {
                $data = $versionBytes
                $code = '200 OK'
                $type = 'application/json; charset=utf-8'
            }
            $headers = "HTTP/1.1 $code`r`nContent-Type: $type`r`nContent-Length: $($data.Length)`r`nConnection: close`r`nX-Content-Type-Options: nosniff`r`nReferrer-Policy: no-referrer`r`nCache-Control: no-store`r`nCross-Origin-Resource-Policy: $resourcePolicy`r`n${assetPolicy}`r`n"
            $headBytes = [System.Text.Encoding]::ASCII.GetBytes($headers)
            $stream.Write($headBytes, 0, $headBytes.Length)
            $stream.Write($data, 0, $data.Length)
            $stream.Flush()
        } catch {
            Write-Host '有一个本地页面连接中断，可在浏览器里刷新重试。' -ForegroundColor Yellow
        } finally {
            $client.Close()
        }
    }
} finally {
    foreach ($entry in $waiting) { try { $entry.Client.Close() } catch {} }
    $server.Stop()
}
