# DSH 启动器宿主冒烟测试（零人工，必要门禁）
# 链路：ready 握手 → init 注入（页面自动回发 __hostState busy:true，宿主镜像、不转发 stdout）
#       → 进程存活断言 → close 指令 → 进程退出断言 + stdout 从未出现 closed。
# 实现注：不用 .NET 进程事件绑 scriptblock（回调在线程池线程无 Runspace，PS5.1 下抛异常崩进程
# ——ps-script.ts 头注同款坑位）；ready 用 ReadLineAsync+Wait 同步等，收尾用 ReadToEnd 全量断言
#（协议仅数行 JSON，管道缓冲无死锁风险）。
# 注意：脚本为 UTF-8 带 BOM（PS5.1 按 ANSI 读无 BOM 脚本会乱码）。
$ErrorActionPreference = 'Stop'
$hostDir = $PSScriptRoot
$exe = Join-Path $hostDir 'host.exe'
if (-not (Test-Path $exe)) { throw "host.exe 不存在：$exe（先运行 build.ps1）" }

# 宿主固定加载 <页面目录>\index.html：测试页拷入临时目录改名
$pageDir = Join-Path $env:TEMP 'dsh-host-smoke'
New-Item -ItemType Directory -Force -Path $pageDir | Out-Null
Copy-Item (Join-Path $hostDir 'test-page.html') (Join-Path $pageDir 'index.html') -Force

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $exe
$psi.Arguments = '"' + $pageDir + '"'
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true

$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
if (-not $proc.Start()) { throw 'host.exe 启动失败' }

try {
    # 1) ready 握手（stdout 首行；进程死则管道 EOF 返回 null）
    $readReady = $proc.StandardOutput.ReadLineAsync()
    if (-not $readReady.Wait(20000)) { throw '失败：20s 未等到 ready 握手' }
    $readyLine = $readReady.Result
    if ($readyLine -eq $null -or $readyLine -notmatch '"event":"ready"') {
        throw "失败：ready 握手不符（首行=「$readyLine」）"
    }
    Write-Host "[PASS] ready 握手：$readyLine"

    # 2) 窗口标题真机自证（窗体真实可见性的完整走查归 Task 7）
    $titleOk = $false
    $deadline = [DateTime]::UtcNow.AddSeconds(10)
    while ([DateTime]::UtcNow -lt $deadline) {
        $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
        if ($p -ne $null -and $p.MainWindowTitle -eq 'DeepSeek Harness 企业版') { $titleOk = $true; break }
        Start-Sleep -Milliseconds 200
    }
    if (-not $titleOk) {
        $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
        throw "失败：MainWindowTitle 不符（实际=「$($p.MainWindowTitle)」）"
    }
    Write-Host '[PASS] 窗口标题：DeepSeek Harness 企业版'

    # 3) init 注入（\uXXXX 转义纯 ASCII——对齐 gui.ts serializeAsciiLine 协议形态）
    #    页面收到后自动回发 __hostState busy:true（宿主镜像、不转发 stdout）
    $proc.StandardInput.WriteLine('{"type":"init","labels":["\u6b65\u9aa4\u4e00","\u6b65\u9aa4\u4e8c"]}')
    $proc.StandardInput.Flush()
    Start-Sleep -Milliseconds 1500
    if ($proc.HasExited) { throw "失败：init 注入后进程退出（exit=$($proc.ExitCode)）" }
    Write-Host '[PASS] init 注入后进程存活（busy=true 镜像中）'

    # 4) close 指令 → 宿主放行关窗退出（busy=true 状态下 close 不弹确认——allowClose 优先）
    $proc.StandardInput.WriteLine('{"type":"close"}')
    $proc.StandardInput.Flush()
    if (-not $proc.WaitForExit(15000)) { throw '失败：close 指令后 15s 进程未退出' }
    Write-Host '[PASS] close 指令后进程退出'

    # 5) stdout 收尾全量断言（进程已退，ReadToEnd 排空管道）
    $rest = $proc.StandardOutput.ReadToEnd()
    $stderr = $proc.StandardError.ReadToEnd()
    $all = @($readyLine) + @($rest -split "`n" | Where-Object { $_.Trim().Length -gt 0 })
    $leaked = @($all | Where-Object { $_ -match '"event":"closed"' })
    if ($leaked.Count -gt 0) { throw "失败：stdout 出现 closed 回传：$($leaked -join ' | ')" }
    Write-Host '[PASS] stdout 全程未出现 closed'
    if ($rest -match '__hostState') { throw '失败：__hostState 内部消息泄漏到 stdout' }
    Write-Host '[PASS] __hostState 内部消息未泄漏 stdout'

    Write-Host ''
    Write-Host "SMOKE 全绿：stdout 共 $($all.Count) 行 -> $($all -join ' ; ')（stderr 空：$([string]::IsNullOrWhiteSpace($stderr))）"
    exit 0
}
catch {
    if (-not $proc.HasExited) { try { $proc.Kill() } catch {} }
    throw
}
