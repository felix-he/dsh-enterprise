# DSH 启动器 WebView2 宿主构建脚本（零构建依赖）
# .NET Framework 自带 csc.exe（C#5 语法）+ vendored 程序集（vendor/，来源见 vendor/VERSION.txt）。
# 产物：host.exe（本目录）+ WebView2Loader.dll（应用目录，native 加载器按应用目录探测）。
$ErrorActionPreference = 'Stop'
$hostDir = $PSScriptRoot

$fw = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $fw 'csc.exe'
if (-not (Test-Path $csc)) { throw "未找到 csc.exe：$csc（需 .NET Framework 4.x）" }

$out = Join-Path $hostDir 'host.exe'
$refs = @(
    (Join-Path $fw 'System.dll'),
    (Join-Path $fw 'System.Core.dll'),
    (Join-Path $fw 'System.Windows.Forms.dll'),
    (Join-Path $fw 'System.Drawing.dll'),
    (Join-Path $fw 'System.Web.Extensions.dll'),  # JavaScriptSerializer（close/__hostState/ready 顶层键检测）
    (Join-Path $hostDir 'vendor\Microsoft.Web.WebView2.Core.dll'),
    (Join-Path $hostDir 'vendor\Microsoft.Web.WebView2.WinForms.dll')
)
$src = Join-Path $hostDir 'src\LauncherHost.cs'
foreach ($r in $refs) { if (-not (Test-Path $r)) { throw "缺少引用程序集：$r" } }

$argList = @('/nologo', '/target:winexe', '/platform:anycpu', '/utf8output', "/out:$out") `
    + ($refs | ForEach-Object { "/r:$_" }) + @($src)

& $csc @argList
if ($LASTEXITCODE -ne 0) { throw "编译失败（exit $LASTEXITCODE）" }

# 程序集拷至 host.exe 同目录：.NET Framework 按应用目录探测（引用与 native 加载器皆然——
# vendor\ 子目录下的 DLL 运行时不可见，探测失败即 FileNotFoundException，真机实证）
# - WebView2Loader.dll（x64）：anycpu 宿主在 64 位系统为 x64 进程（x86 版留档 vendor/win-x86/）
# - 托管程序集：Microsoft.Web.WebView2.Core.dll / Microsoft.Web.WebView2.WinForms.dll
Copy-Item (Join-Path $hostDir 'vendor\WebView2Loader.dll') (Join-Path $hostDir 'WebView2Loader.dll') -Force
Copy-Item (Join-Path $hostDir 'vendor\Microsoft.Web.WebView2.Core.dll') (Join-Path $hostDir 'Microsoft.Web.WebView2.Core.dll') -Force
Copy-Item (Join-Path $hostDir 'vendor\Microsoft.Web.WebView2.WinForms.dll') (Join-Path $hostDir 'Microsoft.Web.WebView2.WinForms.dll') -Force

Write-Host "构建完成：$out"

# 源戳与 host.exe 一起交给 Linux 镜像构建：源码相对路径哈希，与编译机绝对路径无关。
# 源变而忘了重编时，镜像构建比对失败，不会把旧宿主封进安装包。
$stampScript = Join-Path $hostDir 'source-stamp.mjs'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "未找到 node：写入宿主源戳需要 Node.js（与仓库开发环境相同）"
}
& node $stampScript --write
if ($LASTEXITCODE -ne 0) { throw "宿主源戳写入失败（exit $LASTEXITCODE）" }
