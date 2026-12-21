using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("F2A")]
[assembly: AssemblyDescription("F2A")]
[assembly: AssemblyProduct("F2A")]

internal static class F2ATrayProgram
{
    private const int DefaultPort = 7366;
    private const int WorkspacePort = 17366;
    private const int HealthPollIntervalMs = 5000;
    private const int SignalPollIntervalMs = 250;
    private const int UpdatePollIntervalMs = 1000;
    private const int AutoCheckIntervalMs = 30 * 60 * 1000;

    internal sealed class Options
    {
        public string InstallDir;
        public int Port;
        public bool ExplicitPort;
        public bool AutoStart;
        public bool Updated;
        public bool NoLaunchService;
        public bool Probe;
        public string ProbeOutFile;
        public bool StopServiceOnly;
    }

    internal enum TrayState
    {
        Offline,
        Online,
        Busy,
        UpdateAvailable
    }

    [STAThread]
    private static int Main(string[] args)
    {
        Options opts = ParseArgs(args);
        opts.InstallDir = ResolveInstallDir(opts.InstallDir);

        bool isWorkspace = Directory.Exists(Path.Combine(opts.InstallDir, ".git"));
        string installId = ComputeInstallId(opts.InstallDir);

        if (opts.Probe)
            return RunProbe(opts, installId, isWorkspace);
        if (opts.StopServiceOnly)
            return StopExportService(opts.InstallDir, opts.Port, installId, 15000) ? 0 : 3;

        string mutexName = @"Local\F2A-Tray-" + installId;
        bool createdNew;
        using (Mutex mutex = new Mutex(true, mutexName, out createdNew))
        {
            if (!createdNew)
                return 0;

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (TrayAppContext context = new TrayAppContext(opts, installId, isWorkspace))
            {
                Application.Run(context);
            }
            return 0;
        }
    }

    internal static string ResolveInstallDir(string explicitDir)
    {
        if (!string.IsNullOrWhiteSpace(explicitDir))
            return Path.GetFullPath(explicitDir).TrimEnd('\\', '/');

        string baseDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd('\\', '/');
        List<string> candidates = new List<string>();
        candidates.Add(baseDir);

        try
        {
            DirectoryInfo parent = Directory.GetParent(baseDir);
            if (parent != null) candidates.Add(parent.FullName.TrimEnd('\\', '/'));
        }
        catch { }

        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        if (!string.IsNullOrEmpty(appData))
            candidates.Add(Path.Combine(appData, @"Adobe\CEP\extensions\F2A"));
        string commonX86 = Environment.GetEnvironmentVariable("CommonProgramFiles(x86)");
        if (!string.IsNullOrEmpty(commonX86))
            candidates.Add(Path.Combine(commonX86, @"Adobe\CEP\extensions\F2A"));
        string common = Environment.GetFolderPath(Environment.SpecialFolder.CommonProgramFiles);
        if (!string.IsNullOrEmpty(common))
            candidates.Add(Path.Combine(common, @"Adobe\CEP\extensions\F2A"));

        foreach (string dir in candidates)
        {
            if (HasInstallScripts(dir))
                return Path.GetFullPath(dir).TrimEnd('\\', '/');
        }
        return baseDir;
    }

    private static bool HasInstallScripts(string dir)
    {
        if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return false;
        return File.Exists(Path.Combine(dir, @"scripts\set-autostart.ps1")) ||
               File.Exists(Path.Combine(dir, @"scripts\aep-server.cjs"));
    }

    private static Options ParseArgs(string[] args)
    {
        Options opts = new Options();
        opts.Port = DefaultPort;
        for (int i = 0; i < args.Length; i++)
        {
            string arg = args[i];
            if (string.Equals(arg, "--autostart", StringComparison.OrdinalIgnoreCase))
                opts.AutoStart = true;
            else if (string.Equals(arg, "--updated", StringComparison.OrdinalIgnoreCase))
                opts.Updated = true;
            else if (string.Equals(arg, "--no-launch-service", StringComparison.OrdinalIgnoreCase))
                opts.NoLaunchService = true;
            else if (string.Equals(arg, "--probe", StringComparison.OrdinalIgnoreCase))
                opts.Probe = true;
            else if (string.Equals(arg, "--stop-service", StringComparison.OrdinalIgnoreCase))
                opts.StopServiceOnly = true;
            else if (string.Equals(arg, "--workspace", StringComparison.OrdinalIgnoreCase))
            {
                opts.Port = WorkspacePort;
                opts.ExplicitPort = true;
            }
            else if (string.Equals(arg, "--install-dir", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                opts.InstallDir = args[++i];
            else if (string.Equals(arg, "--port", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
            {
                int parsed;
                if (int.TryParse(args[++i], out parsed) && parsed > 0 && parsed <= 65535)
                {
                    opts.Port = parsed;
                    opts.ExplicitPort = true;
                }
            }
            else if (string.Equals(arg, "--probe-out", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                opts.ProbeOutFile = args[++i];
        }
        return opts;
    }

    internal static string ComputeInstallId(string directory)
    {
        string canonical = Path.GetFullPath(directory).TrimEnd('\\', '/').ToLowerInvariant();
        using (SHA256 sha = SHA256.Create())
        {
            byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(canonical));
            StringBuilder sb = new StringBuilder(16);
            for (int i = 0; i < 8; i++)
                sb.Append(hash[i].ToString("x2"));
            return sb.ToString();
        }
    }

    internal static string ReadInstalledVersion(string installDir)
    {
        string manifestPath = Path.Combine(installDir, "package-manifest.json");
        string versionPath = File.Exists(manifestPath) && !Directory.Exists(Path.Combine(installDir, ".git"))
            ? manifestPath
            : Path.Combine(installDir, "version.json");
        try
        {
            if (!File.Exists(versionPath)) return null;
            string raw = File.ReadAllText(versionPath, Encoding.UTF8);
            Dictionary<string, object> parsed = ParseJsonObject(raw);
            return GetString(parsed, "version");
        }
        catch { return null; }
    }

    internal static Dictionary<string, object> ParseJsonObject(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        try
        {
            JavaScriptSerializer serializer = new JavaScriptSerializer();
            return serializer.Deserialize<Dictionary<string, object>>(raw);
        }
        catch { return null; }
    }

    internal static string GetString(Dictionary<string, object> dict, string key)
    {
        if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return null;
        string s = Convert.ToString(dict[key]);
        return string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }

    internal static bool GetBool(Dictionary<string, object> dict, string key)
    {
        if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return false;
        if (dict[key] is bool) return (bool)dict[key];
        bool parsed;
        return bool.TryParse(Convert.ToString(dict[key]), out parsed) && parsed;
    }

    internal static Dictionary<string, object> GetObject(Dictionary<string, object> dict, string key)
    {
        if (dict == null || !dict.ContainsKey(key)) return null;
        return dict[key] as Dictionary<string, object>;
    }

    internal static bool IsNewerVersion(string next, string current)
    {
        if (string.IsNullOrEmpty(next) || string.IsNullOrEmpty(current)) return false;
        string[] a = next.Trim().Split('.');
        string[] b = current.Trim().Split('.');
        if (a.Length != 3 || b.Length != 3)
            return !string.Equals(next.Trim(), current.Trim(), StringComparison.OrdinalIgnoreCase);
        for (int i = 0; i < 3; i++)
        {
            int va, vb;
            if (!int.TryParse(a[i], out va) || !int.TryParse(b[i], out vb))
                return !string.Equals(next.Trim(), current.Trim(), StringComparison.OrdinalIgnoreCase);
            if (va != vb) return va > vb;
        }
        return false;
    }

    internal static HttpResult HttpRequestJson(string method, string url, int timeoutMs)
    {
        HttpResult result = new HttpResult();
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = method;
            req.Proxy = null; // Never route 127.0.0.1 loopback through system/corporate HTTP proxies.
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.KeepAlive = false;
            if (string.Equals(method, "POST", StringComparison.OrdinalIgnoreCase))
            {
                req.ContentType = "application/json";
                req.ContentLength = 0;
            }
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            {
                result.StatusCode = (int)resp.StatusCode;
                result.Ok = result.StatusCode >= 200 && result.StatusCode < 300;
                using (StreamReader reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    result.RawBody = reader.ReadToEnd();
                    result.Json = ParseJsonObject(result.RawBody);
                }
            }
        }
        catch (WebException ex)
        {
            HttpWebResponse errResp = ex.Response as HttpWebResponse;
            if (errResp != null)
            {
                try
                {
                    result.StatusCode = (int)errResp.StatusCode;
                    using (StreamReader reader = new StreamReader(errResp.GetResponseStream(), Encoding.UTF8))
                    {
                        result.RawBody = reader.ReadToEnd();
                        result.Json = ParseJsonObject(result.RawBody);
                    }
                }
                catch { }
                finally { errResp.Close(); }
            }
            result.Error = ex.Message;
        }
        catch (Exception ex)
        {
            result.Error = ex.Message;
        }
        return result;
    }

    internal sealed class HttpResult
    {
        public bool Ok;
        public int StatusCode;
        public string RawBody;
        public Dictionary<string, object> Json;
        public string Error;
    }

    internal static string ResolveLogDirectory(string installDir)
    {
        string localArtifacts = Path.Combine(installDir, @"artifacts\aep-service");
        if (Directory.Exists(localArtifacts)) return localArtifacts;
        string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (!string.IsNullOrEmpty(localAppData))
        {
            string appLogs = Path.Combine(localAppData, @"F2A\logs");
            if (Directory.Exists(appLogs)) return appLogs;
        }
        if (TryEnsureWritableDirectory(localArtifacts)) return localArtifacts;
        if (!string.IsNullOrEmpty(localAppData))
        {
            string appLogs = Path.Combine(localAppData, @"F2A\logs");
            if (TryEnsureWritableDirectory(appLogs)) return appLogs;
        }
        return Path.Combine(Path.GetTempPath(), @"F2A\logs");
    }

    private static bool TryEnsureWritableDirectory(string directory)
    {
        try
        {
            Directory.CreateDirectory(directory);
            string probe = Path.Combine(directory, ".f2a-write-" + Guid.NewGuid().ToString("N"));
            File.WriteAllText(probe, "");
            File.Delete(probe);
            return true;
        }
        catch { return false; }
    }

    internal static ProcessOutput RunPowerShellFile(string scriptPath, string arguments, int timeoutMs)
    {
        ProcessOutput output = new ProcessOutput();
        if (!File.Exists(scriptPath))
        {
            output.ExitCode = -1;
            output.StdErr = "找不到脚本：" + scriptPath;
            return output;
        }
        string ps = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe");
        string fullArgs = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + scriptPath + "\"";
        if (!string.IsNullOrEmpty(arguments))
            fullArgs += " " + arguments;

        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = ps;
        psi.Arguments = fullArgs;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = Encoding.UTF8;
        psi.StandardErrorEncoding = Encoding.UTF8;

        try
        {
            using (Process proc = new Process())
            {
                proc.StartInfo = psi;
                StringBuilder stdOut = new StringBuilder();
                StringBuilder stdErr = new StringBuilder();
                proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (e.Data != null) stdOut.AppendLine(e.Data);
                };
                proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (e.Data != null) stdErr.AppendLine(e.Data);
                };
                proc.Start();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                if (!proc.WaitForExit(timeoutMs))
                {
                    try { proc.Kill(); } catch { }
                    output.ExitCode = -2;
                    output.StdErr = "操作超时，请稍后重试。";
                    return output;
                }
                proc.WaitForExit(500);
                output.ExitCode = proc.ExitCode;
                output.StdOut = stdOut.ToString().Trim();
                output.StdErr = stdErr.ToString().Trim();
            }
        }
        catch (Exception ex)
        {
            output.ExitCode = -1;
            output.StdErr = ex.Message;
        }
        return output;
    }

    internal sealed class ProcessOutput
    {
        public int ExitCode;
        public string StdOut;
        public string StdErr;
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    private static extern bool DestroyIcon(IntPtr handle);

    internal static Icon CreateStatusIcon(TrayState state)
    {
        int size = Math.Max(32, SystemInformation.SmallIconSize.Width * 2);
        using (Bitmap bmp = new Bitmap(size, size))
        using (Graphics g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.CompositingQuality = CompositingQuality.HighQuality;
            g.Clear(Color.Transparent);

            bool drewLogo = false;
            try
            {
                using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("f2a-logo.png"))
                {
                    if (stream != null)
                    {
                        using (Image logo = Image.FromStream(stream))
                        {
                            g.DrawImage(logo, new Rectangle(0, 0, size, size));
                            drewLogo = true;
                        }
                    }
                }
            }
            catch { }

            if (!drewLogo)
            {
                Color bg = Color.FromArgb(255, 250, 251, 255);
                Color fgColor = Color.FromArgb(255, 99, 102, 241);
                using (GraphicsPath card = CreateRoundedRect(new Rectangle(1, 1, size - 2, size - 2), size / 5))
                using (SolidBrush bgBrush = new SolidBrush(bg))
                using (SolidBrush fg = new SolidBrush(fgColor))
                {
                    g.FillPath(bgBrush, card);
                    g.FillRectangle(fg, size * 0.28f, size * 0.22f, size * 0.14f, size * 0.56f);
                    g.FillRectangle(fg, size * 0.28f, size * 0.22f, size * 0.42f, size * 0.13f);
                    g.FillRectangle(fg, size * 0.28f, size * 0.46f, size * 0.32f, size * 0.12f);
                }
            }

            Color dot;
            if (state == TrayState.Online) dot = Color.FromArgb(255, 34, 197, 94);
            else if (state == TrayState.Busy) dot = Color.FromArgb(255, 56, 189, 248);
            else if (state == TrayState.UpdateAvailable) dot = Color.FromArgb(255, 245, 158, 11);
            else dot = Color.FromArgb(255, 239, 68, 68);

            // Status indicator dot at bottom-right with clean white + subtle dark ring for contrast on any taskbar.
            float outerD = size * 0.38f;
            float innerD = size * 0.26f;
            float outerPos = size - outerD;
            float innerPos = outerPos + (outerD - innerD) * 0.5f;
            using (SolidBrush halo = new SolidBrush(Color.FromArgb(255, 255, 255, 255)))
            using (Pen outerRing = new Pen(Color.FromArgb(90, 15, 23, 42), Math.Max(1f, size / 32f)))
            using (SolidBrush dotBrush = new SolidBrush(dot))
            {
                g.FillEllipse(halo, outerPos, outerPos, outerD, outerD);
                g.DrawEllipse(outerRing, outerPos, outerPos, outerD - 0.5f, outerD - 0.5f);
                g.FillEllipse(dotBrush, innerPos, innerPos, innerD, innerD);
            }

            IntPtr hIcon = bmp.GetHicon();
            try
            {
                using (Icon temp = Icon.FromHandle(hIcon))
                {
                    return (Icon)temp.Clone();
                }
            }
            finally
            {
                DestroyIcon(hIcon);
            }
        }
    }

    private static GraphicsPath CreateRoundedRect(Rectangle bounds, int radius)
    {
        int d = radius * 2;
        GraphicsPath path = new GraphicsPath();
        path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
        path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
        path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
        path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    internal static bool StopExportService(string installDir, int port, string expectedInstallId, int timeoutMs)
    {
        HttpResult before = HttpRequestJson("GET", "http://127.0.0.1:" + port + "/health", 1000);
        bool online = before.Ok && before.Json != null && string.Equals(GetString(before.Json, "service"), "f2a-aep", StringComparison.Ordinal);
        if (!online) return true;
        string runningId = GetString(before.Json, "installId");
        if (!string.IsNullOrEmpty(runningId) && !string.IsNullOrEmpty(expectedInstallId) &&
            !string.Equals(runningId, expectedInstallId, StringComparison.OrdinalIgnoreCase))
        {
            // Port is served by a different F2A installation; do not stop another install's service.
            return true;
        }

        // Prefer loopback HTTP /shutdown (works even when installed in read-only Program Files);
        // fall back to .f2a-update-aep for older aep-server.cjs versions.
        HttpResult shut = HttpRequestJson("POST", "http://127.0.0.1:" + port + "/shutdown", 2000);
        string signalPath = Path.Combine(installDir, ".f2a-update-aep");
        bool createdSignal = false;
        try
        {
            if (!shut.Ok && !File.Exists(signalPath))
            {
                File.WriteAllText(signalPath, Guid.NewGuid().ToString("N"));
                createdSignal = true;
            }
            DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline)
            {
                Thread.Sleep(150);
                HttpResult check = HttpRequestJson("GET", "http://127.0.0.1:" + port + "/health", 800);
                bool stillUp = check.Ok && check.Json != null && string.Equals(GetString(check.Json, "service"), "f2a-aep", StringComparison.Ordinal);
                if (!stillUp) return true;
            }
            return false;
        }
        catch
        {
            return false;
        }
        finally
        {
            if (createdSignal)
            {
                try { if (File.Exists(signalPath)) File.Delete(signalPath); } catch { }
            }
        }
    }

    private static int RunProbe(Options opts, string installId, bool isWorkspace)
    {
        // Verify all four status icons render cleanly and dispose without leaking.
        foreach (TrayState s in new TrayState[] { TrayState.Offline, TrayState.Online, TrayState.Busy, TrayState.UpdateAvailable })
        {
            using (Icon icon = CreateStatusIcon(s))
            {
                if (icon.Width <= 0 || icon.Height <= 0) return 2;
            }
        }
        int activePort = opts.Port;
        HttpResult health = HttpRequestJson("GET", "http://127.0.0.1:" + activePort + "/health", 2000);
        bool online = health.Ok && health.Json != null && string.Equals(GetString(health.Json, "service"), "f2a-aep", StringComparison.Ordinal);
        if (!online && isWorkspace && !opts.ExplicitPort && activePort == DefaultPort)
        {
            HttpResult wsHealth = HttpRequestJson("GET", "http://127.0.0.1:" + WorkspacePort + "/health", 1500);
            if (wsHealth.Ok && wsHealth.Json != null && string.Equals(GetString(wsHealth.Json, "service"), "f2a-aep", StringComparison.Ordinal))
            {
                health = wsHealth;
                activePort = WorkspacePort;
                online = true;
            }
        }
        Dictionary<string, object> report = new Dictionary<string, object>();
        report["installDir"] = opts.InstallDir;
        report["installId"] = installId;
        report["isWorkspace"] = isWorkspace;
        report["port"] = activePort;
        report["installedVersion"] = ReadInstalledVersion(opts.InstallDir);
        report["serviceOnline"] = online;
        report["serviceAppVersion"] = health.Json != null ? GetString(health.Json, "appVersion") : null;
        report["serviceInstallId"] = health.Json != null ? GetString(health.Json, "installId") : null;
        report["canUpdate"] = health.Json != null && GetBool(health.Json, "canUpdate");
        string json = new JavaScriptSerializer().Serialize(report);
        if (!string.IsNullOrEmpty(opts.ProbeOutFile))
            File.WriteAllText(opts.ProbeOutFile, json, new UTF8Encoding(false));
        else
            Console.WriteLine(json);
        return 0;
    }

    private sealed class TrayAppContext : ApplicationContext
    {
        private readonly Options _opts;
        private readonly string _installId;
        private readonly bool _isWorkspace;
        private readonly string _trayExitSignal;
        private readonly EventWaitHandle _exitEvent;
        private readonly Control _invoker;
        private readonly NotifyIcon _notifyIcon;
        private readonly ContextMenuStrip _menu;

        private readonly ToolStripMenuItem _statusItem;
        private readonly ToolStripMenuItem _restartItem;
        private readonly ToolStripMenuItem _updateItem;
        private readonly ToolStripMenuItem _autostartItem;
        private readonly ToolStripMenuItem _openLogsItem;
        private readonly ToolStripMenuItem _openDirItem;
        private readonly ToolStripMenuItem _exitItem;

        private readonly Dictionary<TrayState, Icon> _icons = new Dictionary<TrayState, Icon>();
        private readonly System.Windows.Forms.Timer _healthTimer;
        private readonly System.Windows.Forms.Timer _signalTimer;
        private readonly System.Windows.Forms.Timer _updatePollTimer;
        private readonly System.Windows.Forms.Timer _autoCheckTimer;

        private int _activePort;
        private bool _disposed;
        private bool _serviceOnline;
        private bool _serviceDraining;
        private bool _canInstallUpdate;
        private string _appVersion;
        private string _availableVersion;
        private string _availableNotes;
        private bool _restartingService;
        private bool _stoppingAndExiting;
        private bool _checkingUpdate;
        private bool _updatingApp;
        private string _updatingTargetVersion;
        private DateTime _updateDeadlineUtc;
        private bool _autostartEnabled;
        private bool _autostartDisabledByTm;
        private bool _autostartBusy;
        private bool _healthCheckInFlight;
        private bool _shownUpdatedBalloon;
        private bool _notifiedAvailableUpdate;
        private TrayState _currentIconState = TrayState.Offline;

        public TrayAppContext(Options opts, string installId, bool isWorkspace)
        {
            _opts = opts;
            _activePort = opts.Port;
            _installId = installId;
            _isWorkspace = isWorkspace;
            _trayExitSignal = Path.Combine(opts.InstallDir, ".f2a-update-tray");
            _appVersion = ReadInstalledVersion(opts.InstallDir);

            try
            {
                _exitEvent = new EventWaitHandle(false, EventResetMode.ManualReset, @"Local\F2A-Tray-Stop-" + installId);
                _exitEvent.Reset();
            }
            catch { _exitEvent = null; }

            // Hidden control guarantees a valid Win32 handle for Invoke/BeginInvoke from worker threads.
            _invoker = new Control();
            IntPtr _ = _invoker.Handle;

            _icons[TrayState.Offline] = CreateStatusIcon(TrayState.Offline);
            _icons[TrayState.Online] = CreateStatusIcon(TrayState.Online);
            _icons[TrayState.Busy] = CreateStatusIcon(TrayState.Busy);
            _icons[TrayState.UpdateAvailable] = CreateStatusIcon(TrayState.UpdateAvailable);

            _menu = new ContextMenuStrip();
            _menu.Opening += OnMenuOpening;

            _statusItem = new ToolStripMenuItem("F2A · 正在检测服务…");
            _statusItem.Enabled = false;
            _statusItem.Font = new Font(_menu.Font, FontStyle.Bold);

            _restartItem = new ToolStripMenuItem("重启导出服务", null, OnRestartClicked);
            _updateItem = new ToolStripMenuItem("检查更新", null, OnUpdateClicked);
            _autostartItem = new ToolStripMenuItem("开机自启", null, OnAutostartClicked);
            _autostartItem.CheckOnClick = false;
            _openLogsItem = new ToolStripMenuItem("打开日志目录", null, OnOpenLogsClicked);
            _openDirItem = new ToolStripMenuItem("打开安装目录", null, OnOpenDirClicked);
            _exitItem = new ToolStripMenuItem("停止服务并退出", null, OnExitClicked);

            _menu.Items.Add(_statusItem);
            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(_restartItem);
            _menu.Items.Add(_updateItem);
            _menu.Items.Add(_autostartItem);
            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(_openLogsItem);
            _menu.Items.Add(_openDirItem);
            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(_exitItem);

            _notifyIcon = new NotifyIcon();
            _notifyIcon.Icon = _icons[TrayState.Offline];
            _notifyIcon.Text = "F2A - 正在检测服务";
            _notifyIcon.ContextMenuStrip = _menu;
            _notifyIcon.Visible = true;
            _notifyIcon.MouseUp += OnTrayMouseUp;

            _healthTimer = new System.Windows.Forms.Timer();
            _healthTimer.Interval = HealthPollIntervalMs;
            _healthTimer.Tick += delegate { RefreshHealthAsync(false); };
            _healthTimer.Start();

            _signalTimer = new System.Windows.Forms.Timer();
            _signalTimer.Interval = SignalPollIntervalMs;
            _signalTimer.Tick += OnSignalTick;
            _signalTimer.Start();

            _updatePollTimer = new System.Windows.Forms.Timer();
            _updatePollTimer.Interval = UpdatePollIntervalMs;
            _updatePollTimer.Tick += delegate { PollUpdateStatusAsync(); };

            _autoCheckTimer = new System.Windows.Forms.Timer();
            _autoCheckTimer.Interval = 3000;
            _autoCheckTimer.Tick += delegate
            {
                _autoCheckTimer.Interval = AutoCheckIntervalMs;
                if (_serviceOnline && _canInstallUpdate && !_updatingApp && !_checkingUpdate)
                    CheckForUpdateAsync(false);
            };
            _autoCheckTimer.Start();

            UpdateUi();
            RefreshAutostartAsync();
            RefreshHealthAsync(!_opts.NoLaunchService);
        }

        private string BaseUrl
        {
            get { return "http://127.0.0.1:" + _activePort; }
        }

        private void OnTrayMouseUp(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                // Show the same native menu on left-click for quick status inspection.
                try
                {
                    MethodInfo mi = typeof(NotifyIcon).GetMethod("ShowContextMenu", BindingFlags.Instance | BindingFlags.NonPublic);
                    if (mi != null) mi.Invoke(_notifyIcon, null);
                }
                catch { }
            }
        }

        private void OnMenuOpening(object sender, System.ComponentModel.CancelEventArgs e)
        {
            RefreshHealthAsync(false);
            RefreshAutostartAsync();
        }

        private void OnSignalTick(object sender, EventArgs e)
        {
            bool shouldExit = false;
            try
            {
                if (File.Exists(_trayExitSignal)) shouldExit = true;
            }
            catch { }
            if (!shouldExit && _exitEvent != null)
            {
                try
                {
                    if (_exitEvent.WaitOne(0)) shouldExit = true;
                }
                catch { }
            }
            if (shouldExit)
            {
                ShutdownTray();
            }
        }

        private void RunOnUi(Action action)
        {
            if (_disposed) return;
            try
            {
                if (_invoker.IsHandleCreated && !_invoker.IsDisposed)
                    _invoker.BeginInvoke(action);
            }
            catch { }
        }

        private void ShowBalloon(string title, string text, ToolTipIcon icon)
        {
            if (_disposed || _notifyIcon == null) return;
            try
            {
                _notifyIcon.BalloonTipTitle = title;
                _notifyIcon.BalloonTipText = text;
                _notifyIcon.BalloonTipIcon = icon;
                _notifyIcon.ShowBalloonTip(3500);
            }
            catch { }
        }

        private void RefreshHealthAsync(bool launchIfOffline)
        {
            if (_disposed || _healthCheckInFlight) return;
            _healthCheckInFlight = true;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    int probePort = _activePort;
                    HttpResult res = HttpRequestJson("GET", "http://127.0.0.1:" + probePort + "/health", 1500);
                    bool online = res.Ok && res.Json != null && string.Equals(GetString(res.Json, "service"), "f2a-aep", StringComparison.Ordinal);
                    if (!online && _isWorkspace && !_opts.ExplicitPort)
                    {
                        int altPort = probePort == DefaultPort ? WorkspacePort : DefaultPort;
                        HttpResult alt = HttpRequestJson("GET", "http://127.0.0.1:" + altPort + "/health", 1500);
                        if (alt.Ok && alt.Json != null && string.Equals(GetString(alt.Json, "service"), "f2a-aep", StringComparison.Ordinal))
                        {
                            res = alt;
                            probePort = altPort;
                            online = true;
                        }
                    }
                    if (!online && launchIfOffline && !_restartingService && !_updatingApp)
                    {
                        string startScript = Path.Combine(_opts.InstallDir, @"scripts\start-aep-export.ps1");
                        if (File.Exists(startScript))
                        {
                            RunPowerShellFile(startScript, "-Background", 20000);
                            probePort = _opts.Port;
                            res = HttpRequestJson("GET", "http://127.0.0.1:" + probePort + "/health", 1500);
                            online = res.Ok && res.Json != null && string.Equals(GetString(res.Json, "service"), "f2a-aep", StringComparison.Ordinal);
                        }
                    }

                    string appVersion = online ? GetString(res.Json, "appVersion") : ReadInstalledVersion(_opts.InstallDir);
                    bool canUpdate = online && GetBool(res.Json, "canUpdate");
                    bool draining = online && GetBool(res.Json, "draining");

                    RunOnUi(delegate
                    {
                        _activePort = probePort;
                        _serviceOnline = online;
                        _serviceDraining = draining;
                        _canInstallUpdate = canUpdate;
                        if (!string.IsNullOrEmpty(appVersion)) _appVersion = appVersion;
                        if (!string.IsNullOrEmpty(_availableVersion) && !string.IsNullOrEmpty(_appVersion) && !IsNewerVersion(_availableVersion, _appVersion))
                        {
                            _availableVersion = null;
                            _availableNotes = null;
                        }
                        if (_opts.Updated && !_shownUpdatedBalloon && online && !string.IsNullOrEmpty(_appVersion))
                        {
                            _shownUpdatedBalloon = true;
                            ShowBalloon("F2A 更新完成", "已更新到 v" + _appVersion + "，导出服务已重启就绪。", ToolTipIcon.Info);
                        }
                        UpdateUi();
                    });
                }
                finally
                {
                    RunOnUi(delegate { _healthCheckInFlight = false; });
                }
            });
        }

        private void RefreshAutostartAsync()
        {
            if (_disposed || _autostartBusy) return;
            string script = Path.Combine(_opts.InstallDir, @"scripts\set-autostart.ps1");
            if (!File.Exists(script)) return;
            ThreadPool.QueueUserWorkItem(delegate
            {
                ProcessOutput proc = RunPowerShellFile(script, "-Action Status -InstallDirectory \"" + _opts.InstallDir + "\" -Json", 10000);
                if (proc.ExitCode != 0 || string.IsNullOrEmpty(proc.StdOut)) return;
                Dictionary<string, object> parsed = ParseJsonObject(ExtractJson(proc.StdOut));
                if (parsed == null) return;
                bool enabled = GetBool(parsed, "enabled");
                bool disabledByTm = GetBool(parsed, "disabledByTaskManager");
                RunOnUi(delegate
                {
                    _autostartEnabled = enabled;
                    _autostartDisabledByTm = disabledByTm;
                    UpdateUi();
                });
            });
        }

        private static string ExtractJson(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return null;
            int start = raw.IndexOf('{');
            int end = raw.LastIndexOf('}');
            if (start < 0 || end < start) return null;
            return raw.Substring(start, end - start + 1);
        }

        private void OnAutostartClicked(object sender, EventArgs e)
        {
            if (_autostartBusy) return;
            if (_isWorkspace)
            {
                ShowBalloon("F2A 开机自启", "源码开发版不修改开机自启，请使用正式安装版。", ToolTipIcon.Info);
                return;
            }
            string script = Path.Combine(_opts.InstallDir, @"scripts\set-autostart.ps1");
            if (!File.Exists(script))
            {
                ShowBalloon("F2A 开机自启", "未找到开机自启配置脚本。", ToolTipIcon.Warning);
                return;
            }
            bool targetEnable = !_autostartEnabled;
            string action = targetEnable ? "Enable" : "Disable";
            _autostartBusy = true;
            UpdateUi();

            ThreadPool.QueueUserWorkItem(delegate
            {
                ProcessOutput proc = RunPowerShellFile(script, "-Action " + action + " -InstallDirectory \"" + _opts.InstallDir + "\" -Json", 15000);
                Dictionary<string, object> parsed = proc.ExitCode == 0 ? ParseJsonObject(ExtractJson(proc.StdOut)) : null;
                RunOnUi(delegate
                {
                    _autostartBusy = false;
                    if (parsed != null)
                    {
                        _autostartEnabled = GetBool(parsed, "enabled");
                        _autostartDisabledByTm = GetBool(parsed, "disabledByTaskManager");
                        ShowBalloon("F2A 开机自启", _autostartEnabled ? "已开启开机自启。" : "已关闭开机自启。", ToolTipIcon.Info);
                    }
                    else
                    {
                        string detail = FirstLine(proc.StdErr);
                        if (string.IsNullOrEmpty(detail)) detail = FirstLine(proc.StdOut);
                        ShowBalloon("开机自启设置失败", string.IsNullOrEmpty(detail) ? "请稍后重试。" : detail, ToolTipIcon.Error);
                    }
                    UpdateUi();
                });
            });
        }

        private void OnRestartClicked(object sender, EventArgs e)
        {
            if (_restartingService || _updatingApp) return;
            string script = Path.Combine(_opts.InstallDir, @"scripts\start-aep-export.ps1");
            if (!File.Exists(script))
            {
                ShowBalloon("F2A 导出服务", "未找到导出服务启动脚本。", ToolTipIcon.Error);
                return;
            }
            bool wasOnline = _serviceOnline;
            _restartingService = true;
            UpdateUi();

            ThreadPool.QueueUserWorkItem(delegate
            {
                string flag = wasOnline ? "-Restart" : "-Background";
                ProcessOutput proc = RunPowerShellFile(script, flag, 75000);
                RunOnUi(delegate
                {
                    _restartingService = false;
                    if (proc.ExitCode == 0)
                    {
                        ShowBalloon("F2A 导出服务", wasOnline ? "导出服务已重启。" : "导出服务已启动。", ToolTipIcon.Info);
                    }
                    else if (proc.ExitCode == 3)
                    {
                        ShowBalloon("F2A 导出服务", "本地导出服务正在执行任务，请稍后再重启。", ToolTipIcon.Warning);
                    }
                    else
                    {
                        string detail = FirstLine(proc.StdErr);
                        if (string.IsNullOrEmpty(detail)) detail = FirstLine(proc.StdOut);
                        ShowBalloon("导出服务重启失败", string.IsNullOrEmpty(detail) ? "请打开日志目录排查原因。" : detail, ToolTipIcon.Error);
                    }
                    UpdateUi();
                    RefreshHealthAsync(false);
                });
            });
        }

        private void OnUpdateClicked(object sender, EventArgs e)
        {
            if (_updatingApp || _checkingUpdate || _restartingService) return;
            if (!_serviceOnline)
            {
                ShowBalloon("F2A 检查更新", "请先启动本地导出服务后再检查更新。", ToolTipIcon.Warning);
                return;
            }
            if (!_canInstallUpdate)
            {
                ShowBalloon("F2A 检查更新", _isWorkspace ? "源码开发版请通过 Git 更新。" : "当前安装不支持自动更新。", ToolTipIcon.Info);
                return;
            }
            if (!string.IsNullOrEmpty(_availableVersion))
            {
                ConfirmAndInstallUpdate(_availableVersion, _availableNotes);
                return;
            }
            CheckForUpdateAsync(true);
        }

        private void CheckForUpdateAsync(bool userInitiated)
        {
            if (_disposed || _checkingUpdate || _updatingApp) return;
            _checkingUpdate = true;
            UpdateUi();

            ThreadPool.QueueUserWorkItem(delegate
            {
                string url = BaseUrl + "/update/check" + (userInitiated ? "?force=1" : "");
                HttpResult res = HttpRequestJson("GET", url, 20000);
                RunOnUi(delegate
                {
                    _checkingUpdate = false;
                    if (!res.Ok || res.Json == null)
                    {
                        if (userInitiated)
                        {
                            string err = res.Json != null ? GetString(res.Json, "error") : null;
                            ShowBalloon("F2A 检查更新失败", string.IsNullOrEmpty(err) ? "无法检查更新，请检查网络后重试。" : err, ToolTipIcon.Error);
                        }
                        UpdateUi();
                        return;
                    }

                    string installed = GetString(res.Json, "installed");
                    if (!string.IsNullOrEmpty(installed)) _appVersion = installed;
                    _canInstallUpdate = GetBool(res.Json, "canInstall");

                    Dictionary<string, object> status = GetObject(res.Json, "status");
                    string statusState = GetString(status, "state");
                    string statusVer = GetString(status, "version");
                    if (string.Equals(statusState, "installing", StringComparison.Ordinal) &&
                        !string.IsNullOrEmpty(statusVer) &&
                        (string.IsNullOrEmpty(_appVersion) || IsNewerVersion(statusVer, _appVersion)))
                    {
                        BeginUpdatePolling(statusVer);
                        return;
                    }

                    Dictionary<string, object> update = GetObject(res.Json, "update");
                    string nextVer = GetString(update, "version");
                    string notes = GetString(update, "notes");
                    if (!string.IsNullOrEmpty(nextVer) && (string.IsNullOrEmpty(_appVersion) || IsNewerVersion(nextVer, _appVersion)))
                    {
                        _availableVersion = nextVer;
                        _availableNotes = notes;
                        UpdateUi();
                        if (userInitiated)
                        {
                            ConfirmAndInstallUpdate(nextVer, notes);
                        }
                        else if (!_notifiedAvailableUpdate)
                        {
                            _notifiedAvailableUpdate = true;
                            ShowBalloon("发现新版 F2A v" + nextVer, "右键 F2A 图标点击「更新到 v" + nextVer + "」即可安装。", ToolTipIcon.Info);
                        }
                    }
                    else
                    {
                        _availableVersion = null;
                        _availableNotes = null;
                        UpdateUi();
                        if (userInitiated)
                        {
                            string verLabel = string.IsNullOrEmpty(_appVersion) ? "" : "（v" + _appVersion + "）";
                            ShowBalloon("F2A 检查更新", "当前已是最新版本" + verLabel + "。", ToolTipIcon.Info);
                        }
                    }
                });
            });
        }

        private void ConfirmAndInstallUpdate(string targetVersion, string notes)
        {
            string summary = string.IsNullOrWhiteSpace(notes) ? "是否立即下载并更新到 F2A v" + targetVersion + "？" : SummarizeNotes(notes, 480);
            string body = "发现新版 F2A v" + targetVersion + "。\n\n" + summary + "\n\n更新过程会自动重启本地服务，是否立即更新？";
            DialogResult choice = MessageBox.Show(body, "F2A 更新", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (choice != DialogResult.Yes) return;

            _updatingApp = true;
            _updatingTargetVersion = targetVersion;
            _updateDeadlineUtc = DateTime.UtcNow.AddMinutes(2);
            UpdateUi();
            ShowBalloon("正在更新 F2A", "正在下载并校验 v" + targetVersion + " 安装包…", ToolTipIcon.Info);

            ThreadPool.QueueUserWorkItem(delegate
            {
                HttpResult res = HttpRequestJson("POST", BaseUrl + "/update/install", 90000);
                RunOnUi(delegate
                {
                    if (!res.Ok)
                    {
                        _updatingApp = false;
                        _updatingTargetVersion = null;
                        string err = res.Json != null ? GetString(res.Json, "error") : null;
                        ShowBalloon("F2A 更新失败", string.IsNullOrEmpty(err) ? "更新请求失败，请稍后重试。" : err, ToolTipIcon.Error);
                        UpdateUi();
                        return;
                    }
                    string ver = (res.Json != null ? GetString(res.Json, "version") : null) ?? targetVersion;
                    BeginUpdatePolling(ver);
                });
            });
        }

        private void BeginUpdatePolling(string targetVersion)
        {
            _updatingApp = true;
            _updatingTargetVersion = targetVersion;
            _updateDeadlineUtc = DateTime.UtcNow.AddMinutes(2);
            UpdateUi();
            _updatePollTimer.Start();
        }

        private void PollUpdateStatusAsync()
        {
            if (_disposed || !_updatingApp)
            {
                _updatePollTimer.Stop();
                return;
            }
            string target = _updatingTargetVersion;
            ThreadPool.QueueUserWorkItem(delegate
            {
                HttpResult res = HttpRequestJson("GET", BaseUrl + "/update/status", 1500);
                RunOnUi(delegate
                {
                    if (!_updatingApp) return;
                    if (res.Ok && res.Json != null)
                    {
                        string installed = GetString(res.Json, "installed");
                        string state = GetString(res.Json, "state");
                        string ver = GetString(res.Json, "version");
                        if (!string.IsNullOrEmpty(installed)) _appVersion = installed;
                        if (string.Equals(installed, target, StringComparison.Ordinal) ||
                            (string.Equals(state, "completed", StringComparison.Ordinal) && string.Equals(ver, target, StringComparison.Ordinal)))
                        {
                            _updatingApp = false;
                            _updatingTargetVersion = null;
                            _availableVersion = null;
                            _availableNotes = null;
                            _updatePollTimer.Stop();
                            UpdateUi();
                            ShowBalloon("F2A 更新完成", "已更新到 v" + target + "。如已打开 Figma/AE 面板，请重新打开面板生效。", ToolTipIcon.Info);
                            return;
                        }
                        if (string.Equals(state, "failed", StringComparison.Ordinal))
                        {
                            _updatingApp = false;
                            _updatingTargetVersion = null;
                            _updatePollTimer.Stop();
                            UpdateUi();
                            string err = GetString(res.Json, "error");
                            ShowBalloon("F2A 更新失败", string.IsNullOrEmpty(err) ? "安装失败，请重试。" : err, ToolTipIcon.Error);
                            return;
                        }
                    }
                    if (DateTime.UtcNow >= _updateDeadlineUtc)
                    {
                        _updatingApp = false;
                        _updatingTargetVersion = null;
                        _updatePollTimer.Stop();
                        UpdateUi();
                        ShowBalloon("F2A 更新超时", "请检查服务状态或重新检查更新。", ToolTipIcon.Warning);
                    }
                });
            });
        }

        private void OnOpenLogsClicked(object sender, EventArgs e)
        {
            try
            {
                string logDir = ResolveLogDirectory(_opts.InstallDir);
                Directory.CreateDirectory(logDir);
                Process.Start("explorer.exe", "\"" + logDir + "\"");
            }
            catch (Exception ex)
            {
                ShowBalloon("打开日志目录失败", ex.Message, ToolTipIcon.Error);
            }
        }

        private void OnOpenDirClicked(object sender, EventArgs e)
        {
            try
            {
                Process.Start("explorer.exe", "\"" + _opts.InstallDir + "\"");
            }
            catch (Exception ex)
            {
                ShowBalloon("打开安装目录失败", ex.Message, ToolTipIcon.Error);
            }
        }

        private void OnExitClicked(object sender, EventArgs e)
        {
            if (_stoppingAndExiting) return;
            if (_updatingApp)
            {
                ShowBalloon("F2A 正在更新", "请等待当前更新完成后再退出。", ToolTipIcon.Warning);
                return;
            }
            if (!_serviceOnline)
            {
                ShutdownTray();
                return;
            }
            _stoppingAndExiting = true;
            UpdateUi();
            int port = _activePort;
            ThreadPool.QueueUserWorkItem(delegate
            {
                bool stopped = StopExportService(_opts.InstallDir, port, _installId, 15000);
                RunOnUi(delegate
                {
                    if (stopped)
                    {
                        ShutdownTray();
                    }
                    else
                    {
                        _stoppingAndExiting = false;
                        UpdateUi();
                        ShowBalloon("无法停止导出服务", "导出任务仍在进行中，请完成后再退出。", ToolTipIcon.Warning);
                    }
                });
            });
        }

        private void ShutdownTray()
        {
            if (_disposed) return;
            _disposed = true;
            try { _healthTimer.Stop(); } catch { }
            try { _signalTimer.Stop(); } catch { }
            try { _updatePollTimer.Stop(); } catch { }
            try { _autoCheckTimer.Stop(); } catch { }
            try { _notifyIcon.Visible = false; } catch { }
            ExitThread();
        }

        private void UpdateUi()
        {
            if (_disposed) return;
            string verPart = string.IsNullOrEmpty(_appVersion) ? "F2A" : "F2A v" + _appVersion;
            TrayState state;
            string statusText;
            string tipText;

            if (_stoppingAndExiting)
            {
                state = TrayState.Busy;
                statusText = verPart + " · 正在停止导出服务…";
                tipText = verPart + " - 正在停止导出服务";
            }
            else if (_updatingApp)
            {
                state = TrayState.Busy;
                string tgt = string.IsNullOrEmpty(_updatingTargetVersion) ? "新版" : "v" + _updatingTargetVersion;
                statusText = verPart + " · 正在更新到 " + tgt + "…";
                tipText = verPart + " - 正在更新到 " + tgt;
            }
            else if (_restartingService)
            {
                state = TrayState.Busy;
                statusText = verPart + " · 正在重启导出服务…";
                tipText = verPart + " - 正在重启导出服务";
            }
            else if (!_serviceOnline)
            {
                state = TrayState.Offline;
                statusText = verPart + " · 导出服务未运行";
                tipText = verPart + " - 导出服务未运行";
            }
            else if (_serviceDraining)
            {
                state = TrayState.Busy;
                statusText = verPart + " · 导出服务正在刷新…";
                tipText = verPart + " - 导出服务正在刷新";
            }
            else if (!string.IsNullOrEmpty(_availableVersion))
            {
                state = TrayState.UpdateAvailable;
                statusText = verPart + " · 有新版 v" + _availableVersion;
                tipText = verPart + " - 发现新版 v" + _availableVersion;
            }
            else
            {
                state = TrayState.Online;
                statusText = verPart + " · 导出服务运行中";
                tipText = verPart + " - 导出服务运行中";
            }

            if (_isWorkspace) statusText += "（开发版）";
            _statusItem.Text = statusText;

            if (tipText.Length > 63) tipText = tipText.Substring(0, 63);
            _notifyIcon.Text = tipText;

            if (_currentIconState != state)
            {
                _currentIconState = state;
                _notifyIcon.Icon = _icons[state];
            }

            _restartItem.Text = _serviceOnline ? "重启导出服务" : "启动导出服务";
            _restartItem.Enabled = !_restartingService && !_updatingApp && !_stoppingAndExiting;

            if (_stoppingAndExiting)
            {
                _updateItem.Enabled = false;
            }
            else if (_updatingApp)
            {
                _updateItem.Text = "正在更新…";
                _updateItem.Enabled = false;
            }
            else if (_checkingUpdate)
            {
                _updateItem.Text = "正在检查更新…";
                _updateItem.Enabled = false;
            }
            else if (!string.IsNullOrEmpty(_availableVersion))
            {
                _updateItem.Text = "更新到 v" + _availableVersion;
                _updateItem.Enabled = _serviceOnline && _canInstallUpdate && !_restartingService;
            }
            else
            {
                _updateItem.Text = "检查更新";
                _updateItem.Enabled = _serviceOnline && !_restartingService;
            }

            _autostartItem.Checked = _autostartEnabled;
            _autostartItem.Enabled = !_autostartBusy && !_isWorkspace && !_stoppingAndExiting;
            if (_autostartBusy) _autostartItem.Text = "开机自启（保存中…）";
            else if (_isWorkspace) _autostartItem.Text = "开机自启（开发版不可用）";
            else if (_autostartDisabledByTm) _autostartItem.Text = "开机自启（任务管理器已禁用）";
            else _autostartItem.Text = "开机自启";

            _exitItem.Enabled = !_stoppingAndExiting && !_updatingApp;
            _exitItem.Text = _stoppingAndExiting ? "正在停止服务并退出…" : "停止服务并退出";
        }

        private static string FirstLine(string text)
        {
            if (string.IsNullOrWhiteSpace(text)) return "";
            string[] lines = text.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < lines.Length; i++)
            {
                string trimmed = lines[i].Trim();
                if (!string.IsNullOrEmpty(trimmed)) return trimmed;
            }
            return "";
        }

        private static string SummarizeNotes(string notes, int maxLen)
        {
            string clean = notes.Replace("\r\n", "\n").Trim();
            if (clean.Length <= maxLen) return clean;
            return clean.Substring(0, maxLen).TrimEnd() + "\n…";
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _disposed = true;
                try { _healthTimer.Dispose(); } catch { }
                try { _signalTimer.Dispose(); } catch { }
                try { _updatePollTimer.Dispose(); } catch { }
                try { _autoCheckTimer.Dispose(); } catch { }
                try { _notifyIcon.Visible = false; _notifyIcon.Dispose(); } catch { }
                try { _menu.Dispose(); } catch { }
                try { _invoker.Dispose(); } catch { }
                if (_exitEvent != null) { try { _exitEvent.Dispose(); } catch { } }
                foreach (Icon icon in _icons.Values)
                {
                    try { icon.Dispose(); } catch { }
                }
                _icons.Clear();
            }
            base.Dispose(disposing);
        }
    }
}
