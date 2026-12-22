// DSH 企业启动器 WebView2 宿主（哑壳）
// 协议唯一事实源 = packages/client-shell/src/launcher/gui.ts（GuiCommand / GuiEvent JSON 行）。
// 宿主不含业务逻辑：stdin JSON 行原文注入页面（postMessage）；页面 WebMessage 原文写 stdout；
// 宿主仅消费两类内部消息——close 指令（放行关窗、不回传 closed）与 __hostState.busy 镜像
// （busy 关窗二次确认，语义/文案逐字照抄旧壳 ps-script.ts）。
// 语法约束：C#5（.NET Framework 自带 csc.exe 编译，零构建依赖——不用字符串插值/?./nameof/
// 表达式体成员/out var/using static；async/await 为 C#5 特性可用）。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Dsh.Enterprise.LauncherHost
{
    internal static class LauncherHost
    {
        private const string AppTitle = "DeepSeek Harness 企业版";
        private const string VirtualHost = "dsh-launcher.local";

        // 系统级 DPI 感知：避免 125%/150% 缩放时整窗被 DWM 位图拉伸发糊。
        // 若已被 manifest 或系统 shim 设置过则返回 false，重复调用无害。
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        // ── 协议桥状态（UI 线程访问，除标注外）──
        private static Form _form;
        private static CoreWebView2 _core;        // UI 线程（EnsureCoreWebView2Async 完成后非空）
        private static volatile bool _pageReady;  // 首个 ready 事件后置位：stdin 指令由缓冲转直通
        private static bool _busy;                // 页面 __hostState 镜像：编排进行中（关窗二次确认）
        private static bool _allowClose;          // close 指令 / stdin EOF 触发的关闭：跳过确认、不回传 closed
        private static readonly Queue<string> _pending = new Queue<string>(); // ready 前到达的指令（原序缓冲）
        private static readonly object _sync = new object(); // _pending 与 _pageReady 的跨线程锁
        private static StreamWriter _stdout;      // UTF-8 无 BOM、AutoFlush（stdout=Node 管道）

        [STAThread]
        private static int Main(string[] args)
        {
            // stdout 走 StreamWriter 直包装（UTF-8 无 BOM——Node 侧 utf8 解码；不用 Console.WriteLine，
            // 其编码随控制台代码页，跨机器不可假设）
            _stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
            _stdout.AutoFlush = true;

            // 命令行：host.exe <页面目录绝对路径>（哑壳只认目录里的 index.html，不关心页面内容）
            if (args.Length != 1 || !File.Exists(Path.Combine(args[0], "index.html")))
            {
                MessageBox.Show("启动器宿主参数错误：需要页面目录（含 index.html）。", AppTitle,
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
            string pageDir = Path.GetFullPath(args[0]);

            // DPI 感知必须在任何窗口/句柄创建之前声明（本次宿主改动③，规范 §2.5）
            SetProcessDPIAware();

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            _form = new Form();
            // 哑壳无 WinForms 控件布局（WebView2 Dock=Fill），禁用框架按字体/DPI 自动缩放，
            // 窗口尺寸完全由下方 ClientSize 决定（规范 §2.5）
            _form.AutoScaleMode = AutoScaleMode.None;
            _form.Text = "登录";                            // 短名：品牌名已在左栏，避免标题栏重复（规范 §7.6）
            // 客户区 720×648（逻辑口径）。DPI 感知后 Win32 坐标是物理像素，必须按实际 DPI 换算，
            // 否则 150% 下客户区物理宽仅 720、装不下 CSS 720×1.5 的页面（规范 §2.1、§2.5）
            using (Graphics g = _form.CreateGraphics())
            {
                float scale = g.DpiX / 96f;
                _form.ClientSize = new Size((int)Math.Round(720 * scale), (int)Math.Round(648 * scale));
            }
            _form.FormBorderStyle = FormBorderStyle.FixedSingle;
            _form.MaximizeBox = false;                      // 不可最大化
            _form.StartPosition = FormStartPosition.CenterScreen;
            _form.FormClosing += OnFormClosing;

            WebView2 webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            _form.Controls.Add(webView);
            InitWebViewAsync(webView, pageDir); // async void：fire-and-forget，异常弹窗后退出

            // 预建窗体句柄：保证 stdin 线程 InvokeRequired 判定一致（句柄未创建时恒 false 的经典坑）
            IntPtr handle = _form.Handle;

            // stdin 读线程（后台线程：窗体关闭进程退出时不被 ReadLine 阻塞挂起）
            Thread reader = new Thread(StdinLoop);
            reader.IsBackground = true;
            reader.Start();

            Application.Run(_form);

            // 窗体已关：flush stdout 后退出（stdin 线程为后台线程随进程终止，无挂起）
            try { _stdout.Flush(); } catch (Exception) { }
            return 0;
        }

        // WebView2 初始化（UI 线程发起；WinForms 同步上下文保证 continuation 回 UI 线程）
        private static async void InitWebViewAsync(WebView2 webView, string pageDir)
        {
            try
            {
                // userDataFolder：%LOCALAPPDATA% 下固定目录（WebView2 localStorage/cookie 跨启动保留；
                // 与安装器 launcher 落点同产品族路径 DeepSeek Harness Enterprise）
                string userDataFolder = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "DeepSeek Harness Enterprise",
                    "launcher-webview");
                Directory.CreateDirectory(userDataFolder);
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(
                    null, userDataFolder, null);
                await webView.EnsureCoreWebView2Async(env);
                _core = webView.CoreWebView2;
                _core.WebMessageReceived += OnWebMessageReceived;
                // 虚拟域名映射本地页面目录 → 页面以 https 同源加载（免疫 file:// 的 CORS/本地路径限制）
                _core.SetVirtualHostNameToFolderMapping(VirtualHost, pageDir,
                    CoreWebView2HostResourceAccessKind.Allow);
                _core.Navigate("https://" + VirtualHost + "/index.html");
            }
            catch (Exception ex)
            {
                // GUI 程序静默退出等于黑盒：致命初始化错误弹窗（与 gui.ts showFatalBox 同语义）
                MessageBox.Show("初始化 WebView2 失败：" + ex.Message, AppTitle,
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                Environment.Exit(1);
            }
        }

        // ── stdin → 页面（Node 下行指令桥）──
        private static void StdinLoop()
        {
            // stdin 为 Node 管道，协议体纯 ASCII（gui.ts serializeAsciiLine 非 ASCII 转 \uXXXX）——
            // UTF-8 读对 ASCII 透明，免疫编码差异
            using (StreamReader stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)))
            {
                while (true)
                {
                    string line;
                    try { line = stdin.ReadLine(); }
                    catch (Exception) { break; }
                    if (line == null) { break; } // EOF
                    if (line.Trim().Length == 0) { continue; }
                    HandleStdinLine(line);
                }
            }
            OnStdinEof();
        }

        private static void HandleStdinLine(string line)
        {
            // close 指令：宿主消费（不注入页面）——放行关窗、不回传 closed（旧壳语义）
            Dictionary<string, object> cmd = ParseObject(line);
            object type;
            if (cmd != null && cmd.TryGetValue("type", out type) && ToText(type) == "close")
            {
                RunOnUi(delegate
                {
                    _allowClose = true;
                    CloseForm();
                });
                return;
            }
            // 其余指令：ready 前进缓冲（原序保留），ready 后直通注入
            lock (_sync)
            {
                if (!_pageReady) { _pending.Enqueue(line); return; }
            }
            string payload = line;
            RunOnUi(delegate { PostToPage(payload); }); // 注入必须 marshal 回 UI 线程
        }

        private static void PostToPage(string line)
        {
            if (_core == null) { return; }
            // 字符串注入（PostWebMessageAsString）：页面 message 事件 e.data 为原始 JSON 行字符串，自行 JSON.parse
            try { _core.PostWebMessageAsString(line); }
            catch (Exception) { } // 页面/浏览器已关（窗体关闭竞态）
        }

        private static void OnStdinEof()
        {
            // Node 先死（stdin EOF）：无事件消费者——放行关闭（跳过 busy 确认与 closed 回传），进程不挂起
            RunOnUi(delegate
            {
                _allowClose = true;
                CloseForm();
            });
        }

        // ── 页面 → stdout（Node 上行事件桥，UI 线程）──
        private static void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs args)
        {
            string json = args.WebMessageAsJson; // 页面 postMessage(对象) 的 JSON 文本
            if (json == null) { return; }
            Dictionary<string, object> obj = ParseObject(json);
            if (obj == null)
            {
                WriteStdoutLine(json); // 非对象消息（如字符串）：原文转发，Node 侧坏行忽略
                return;
            }
            // __hostState：宿主内部消息（busy 镜像），不转发 stdout
            object state;
            if (obj.TryGetValue("__hostState", out state))
            {
                Dictionary<string, object> stateMap = state as Dictionary<string, object>;
                if (stateMap != null)
                {
                    object busy;
                    if (stateMap.TryGetValue("busy", out busy)) { _busy = ToBool(busy); }
                }
                return;
            }
            // GuiEvent：JSON 行原文写 stdout
            WriteStdoutLine(json);
            // 首个 ready 事件：解锁缓冲 flush（原序注入页面；该消息本身已照常转发 stdout）
            object ev;
            if (obj.TryGetValue("event", out ev) && ToText(ev) == "ready")
            {
                bool first = false;
                lock (_sync)
                {
                    if (!_pageReady) { _pageReady = true; first = true; }
                }
                if (first)
                {
                    while (true)
                    {
                        string line = null;
                        lock (_sync) { if (_pending.Count > 0) { line = _pending.Dequeue(); } }
                        if (line == null) { break; }
                        PostToPage(line);
                    }
                }
            }
        }

        // ── 关窗语义（文案/流程逐字照抄 ps-script.ts FormClosing）──
        private static void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (_allowClose) { return; } // close 指令 / stdin EOF：直接放行（不回传 closed）
            if (_busy)
            {
                DialogResult r = MessageBox.Show(_form,
                    "配置编排尚未完成，退出可能导致配置不完整（下次登录会自动重新配置）。确定退出吗？",
                    "确认退出", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
                if (r != DialogResult.Yes) { e.Cancel = true; return; }
            }
            WriteStdoutLine("{\"event\":\"closed\"}");
        }

        // ── 基础设施 ──
        private static void CloseForm()
        {
            if (_form == null || _form.IsDisposed) { return; }
            try { _form.Close(); }
            catch (Exception) { }
        }

        private static void RunOnUi(Action action)
        {
            Form form = _form;
            if (form == null || form.IsDisposed) { return; }
            if (form.IsHandleCreated && form.InvokeRequired)
            {
                try { form.BeginInvoke(action); }
                catch (Exception) { } // 消息循环已退（窗体关闭中）
                return;
            }
            action(); // 同线程（Main 构造期）或无句柄：直接执行
        }

        private static void WriteStdoutLine(string json)
        {
            lock (_stdout)
            {
                try { _stdout.WriteLine(json); }
                catch (Exception) { } // 管道断（Node 已死）：吞
            }
        }

        private static Dictionary<string, object> ParseObject(string json)
        {
            try
            {
                // JavaScriptSerializer（System.Web.Extensions，Framework 自带）：仅用于顶层键检测
                // （close 指令 / __hostState / ready），宿主不解释消息语义
                JavaScriptSerializer ser = new JavaScriptSerializer();
                return ser.DeserializeObject(json) as Dictionary<string, object>;
            }
            catch (Exception) { return null; }
        }

        private static string ToText(object v)
        {
            if (v == null) { return null; }
            return Convert.ToString(v);
        }

        private static bool ToBool(object v)
        {
            if (v is bool) { return (bool)v; }
            try { return Convert.ToBoolean(v); }
            catch (Exception) { return false; }
        }
    }
}
