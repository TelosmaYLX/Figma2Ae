param(
    [string]$InitialName = '',
    [string]$InitialDirectory = '',
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @'
using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;

public static class F2ADialogTopMost {
    private delegate bool EnumThreadProc(IntPtr hWnd, IntPtr lParam);
    private delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);
    private delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);
    private delegate IntPtr SubclassProc(IntPtr hWnd, uint uMsg, IntPtr wParam, IntPtr lParam, UIntPtr uIdSubclass, UIntPtr dwRefData);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MONITORINFO {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PAINTSTRUCT {
        public IntPtr hdc;
        public bool fErase;
        public RECT rcPaint;
        public bool fRestore;
        public bool fIncUpdate;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)] public byte[] rgbReserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct HIGHCONTRAST {
        public uint cbSize;
        public uint dwFlags;
        public IntPtr lpszDefaultScheme;
    }

    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr LoadLibrary(string lpFileName);
    [DllImport("kernel32.dll")] private static extern bool FreeLibrary(IntPtr hModule);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool GetUserPreferredUILanguages(uint flags, out uint num, char[] buf, ref uint size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool SetProcessPreferredUILanguages(uint flags, char[] langs, out uint num);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool SetThreadPreferredUILanguages(uint flags, char[] langs, out uint num);

    [DllImport("user32.dll")] private static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] private static extern bool SystemParametersInfo(uint uiAction, uint uiParam, ref HIGHCONTRAST pvParam, uint fWinIni);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int LoadString(IntPtr hInstance, uint uID, StringBuilder lpBuffer, int cchBufferMax);
    [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint threadId, EnumThreadProc cb, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr hWndParent, EnumChildProc cb, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] private static extern bool MapWindowPoints(IntPtr hFrom, IntPtr hTo, ref RECT rect, uint cPoints);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint dwFlags);
    [DllImport("user32.dll")] private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int maxCount);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetActiveWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern IntPtr SetActiveWindow(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int MessageBoxW(IntPtr hWnd, string lpText, string lpCaption, uint uType);
    [DllImport("user32.dll")] private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern IntPtr BeginPaint(IntPtr hWnd, out PAINTSTRUCT lpPaint);
    [DllImport("user32.dll")] private static extern bool EndPaint(IntPtr hWnd, ref PAINTSTRUCT lpPaint);
    [DllImport("user32.dll")] private static extern int FillRect(IntPtr hdc, ref RECT lprc, IntPtr hbr);
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
    [DllImport("user32.dll")] private static extern bool RedrawWindow(IntPtr hWnd, IntPtr lprcUpdate, IntPtr hrgnUpdate, uint flags);

    [DllImport("comctl32.dll")] private static extern bool SetWindowSubclass(IntPtr hWnd, SubclassProc pfnSubclass, UIntPtr uIdSubclass, UIntPtr dwRefData);
    [DllImport("comctl32.dll")] private static extern bool RemoveWindowSubclass(IntPtr hWnd, SubclassProc pfnSubclass, UIntPtr uIdSubclass);
    [DllImport("comctl32.dll")] private static extern IntPtr DefSubclassProc(IntPtr hWnd, uint uMsg, IntPtr wParam, IntPtr lParam);

    [DllImport("gdi32.dll")] private static extern uint SetTextColor(IntPtr hdc, uint color);
    [DllImport("gdi32.dll")] private static extern uint SetBkColor(IntPtr hdc, uint color);
    [DllImport("gdi32.dll")] private static extern int SetBkMode(IntPtr hdc, int mode);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateSolidBrush(uint color);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr hObj);

    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hWnd, int attr, ref int val, int size);
    [DllImport("uxtheme.dll", EntryPoint = "#132")] private static extern bool ShouldAppsUseDarkMode();
    [DllImport("uxtheme.dll", EntryPoint = "#133")] private static extern bool AllowDarkModeForWindow(IntPtr hWnd, bool allow);
    [DllImport("uxtheme.dll", EntryPoint = "#135")] private static extern int SetPreferredAppMode(int mode);
    [DllImport("uxtheme.dll", EntryPoint = "#136")] private static extern void FlushMenuThemes();
    [DllImport("uxtheme.dll", CharSet = CharSet.Unicode)] private static extern int SetWindowTheme(IntPtr hWnd, string pszSubAppName, string pszSubIdList);

    private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOZORDER = 0x0004;
    private const uint SWP_NOACTIVATE = 0x0010;
    private const uint SWP_SHOWWINDOW = 0x0040;
    private const int SW_SHOWNORMAL = 1;
    private const int SW_RESTORE = 9;
    private const uint MB_YESNO = 0x00000004;
    private const uint MB_ICONWARNING = 0x00000030;
    private const uint MB_DEFBUTTON2 = 0x00000100;
    private const int IDYES = 6;

    private static readonly Regex WindowsReserved = new Regex(@"[<>:""/\\|?*\x00-\x1f]", RegexOptions.Compiled);
    private static readonly Regex ReservedDevice = new Regex(@"^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9\u00B9\u00B2\u00B3]|LPT[1-9\u00B9\u00B2\u00B3]) *(?:\.|$)", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static volatile bool _stop = false;
    private static bool _darkMode = false;
    private static IntPtr _hook = IntPtr.Zero;
    private static HookProc _hookProc;
    private static SubclassProc _subProc;
    private static IntPtr _ownerForCenter = IntPtr.Zero;
    private static IntPtr _bgBrush = IntPtr.Zero;
    private static IntPtr _footerBrush = IntPtr.Zero;
    private static IntPtr _sepBrush = IntPtr.Zero;

    public static void Reset() { _stop = false; }
    public static void Stop() { _stop = true; }

    private static bool IsHighContrastEnabled() {
        try {
            var hc = new HIGHCONTRAST { cbSize = (uint)Marshal.SizeOf(typeof(HIGHCONTRAST)) };
            if (SystemParametersInfo(0x0042, hc.cbSize, ref hc, 0)) {
                return (hc.dwFlags & 0x0001) != 0; // HCF_HIGHCONTRASTON
            }
        } catch { }
        return false;
    }

    private static bool DetectSystemDarkMode() {
        if (IsHighContrastEnabled()) return false;
        try {
            using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")) {
                if (key != null) {
                    object val = key.GetValue("AppsUseLightTheme");
                    if (val is int) return ((int)val) == 0;
                }
            }
        } catch { }
        try { return ShouldAppsUseDarkMode(); } catch { }
        return false;
    }

    public static void RestoreUserUiLanguage() {
        try {
            uint num = 0;
            SetThreadPreferredUILanguages(0x001, null, out num); // MUI_RESET_FILTERS
            uint size = 256;
            var buf = new char[size];
            if (GetUserPreferredUILanguages(0x08, out num, buf, ref size) && size > 0) {
                var langs = new char[size];
                Array.Copy(buf, langs, size);
                string primary = new string(langs).Split('\0')[0];
                if (!string.IsNullOrEmpty(primary)) {
                    Thread.CurrentThread.CurrentUICulture = new CultureInfo(primary);
                }
                SetProcessPreferredUILanguages(0x08, langs, out num);
                SetThreadPreferredUILanguages(0x08, langs, out num);
            }
        } catch { }
    }

    // Restores Per-Monitor V2 DPI awareness, user Windows display language (clearing PowerShell's
    // MUI_CONSOLE_FILTER that forces en-US on hidden console processes), and Windows Dark/Light mode.
    public static void InitializeNativeHost() {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
        RestoreUserUiLanguage();
        try {
            SetPreferredAppMode(1); // AllowDark -> follows system Light/Dark setting
            FlushMenuThemes();
        } catch { }
        _darkMode = DetectSystemDarkMode();
    }

    public static IntPtr FindDialogWindow(uint uiThreadId, string expectedTitle) {
        IntPtr exact = IntPtr.Zero;
        IntPtr fallback = IntPtr.Zero;
        EnumThreadWindows(uiThreadId, (hWnd, lParam) => {
            var cls = new StringBuilder(64);
            GetClassName(hWnd, cls, cls.Capacity);
            var title = new StringBuilder(256);
            GetWindowText(hWnd, title, title.Capacity);
            string clsName = cls.ToString();
            string titleText = title.ToString();
            if (!string.IsNullOrEmpty(expectedTitle) && titleText == expectedTitle) {
                exact = hWnd;
                return false;
            }
            if (clsName == "#32770") {
                RECT r;
                if (GetWindowRect(hWnd, out r) && (r.Right - r.Left) >= 200 && (r.Bottom - r.Top) >= 120) {
                    exact = hWnd;
                    return false;
                }
            }
            if (fallback == IntPtr.Zero && IsWindowVisible(hWnd)) {
                RECT r;
                if (GetWindowRect(hWnd, out r) && (r.Right - r.Left) >= 200 && (r.Bottom - r.Top) >= 120) {
                    fallback = hWnd;
                }
            }
            return true;
        }, IntPtr.Zero);
        return exact != IntPtr.Zero ? exact : fallback;
    }

    public static bool Promote(IntPtr hWnd, uint uiThreadId) {
        if (hWnd == IntPtr.Zero) return false;
        uint dummy;
        IntPtr fg = GetForegroundWindow();
        uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
        uint curThread = GetCurrentThreadId();
        bool attachedFg = fgThread != 0 && fgThread != curThread && AttachThreadInput(curThread, fgThread, true);
        bool attachedUi = uiThreadId != 0 && uiThreadId != curThread && AttachThreadInput(curThread, uiThreadId, true);
        try {
            ShowWindow(hWnd, IsIconic(hWnd) ? SW_RESTORE : SW_SHOWNORMAL);
            SetWindowPos(hWnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
            BringWindowToTop(hWnd);
            SetForegroundWindow(hWnd);
            SetActiveWindow(hWnd);
        } finally {
            if (attachedUi) AttachThreadInput(curThread, uiThreadId, false);
            if (attachedFg) AttachThreadInput(curThread, fgThread, false);
        }
        return true;
    }

    public static Thread StartPromote(uint uiThreadId, string expectedTitle) {
        _stop = false;
        var t = new Thread(() => {
            for (int i = 0; i < 100 && !_stop; i++) {
                IntPtr hWnd = FindDialogWindow(uiThreadId, expectedTitle);
                if (hWnd != IntPtr.Zero) {
                    Promote(hWnd, uiThreadId);
                    Thread.Sleep(150);
                    if (!_stop) Promote(hWnd, uiThreadId);
                    Thread.Sleep(300);
                    if (!_stop) Promote(hWnd, uiThreadId);
                    return;
                }
                Thread.Sleep(40);
            }
        });
        t.IsBackground = true;
        t.Start();
        return t;
    }

    // Mirrors host/figma/aeFilename.js so collision checks resolve the exact target folder or file.
    public static string SanitizeAeFilename(string name, string fallback, int maxLength) {
        string raw = string.IsNullOrEmpty(name) ? fallback : name;
        string cleaned = WindowsReserved.Replace(raw, "_").Replace("%", "_");
        if (cleaned.Length > maxLength) cleaned = cleaned.Substring(0, maxLength);
        if (cleaned.Length > 0 && cleaned[cleaned.Length - 1] >= '\uD800' && cleaned[cleaned.Length - 1] <= '\uDBFF') {
            cleaned = cleaned.Substring(0, cleaned.Length - 1);
        }
        cleaned = cleaned.TrimEnd('.', ' ');
        if (string.IsNullOrEmpty(cleaned)) cleaned = fallback;
        if (ReservedDevice.IsMatch(cleaned)) cleaned = "_" + cleaned;
        return cleaned;
    }

    private static string StripTrailingExtension(string name, string exportKind) {
        if (string.IsNullOrEmpty(name)) return "";
        if (exportKind == "aep") return Regex.Replace(name, @"\.aep$", "", RegexOptions.IgnoreCase);
        if (exportKind == "web") return Regex.Replace(name, @"\.html?$", "", RegexOptions.IgnoreCase);
        if (exportKind == "psd") return Regex.Replace(name, @"\.psd$", "", RegexOptions.IgnoreCase);
        return name;
    }

    private static bool PathExists(string p) {
        return File.Exists(p) || Directory.Exists(p);
    }

    // Returns the display name that would be replaced by this export, or null if no conflict exists.
    public static string FindOverwriteTarget(string selectedPath, string exportKind) {
        if (string.IsNullOrEmpty(selectedPath)) return null;
        string full = Path.GetFullPath(selectedPath);
        if (File.Exists(full)) return Path.GetFileName(full);
        string parent = Path.GetDirectoryName(full);
        if (string.IsNullOrEmpty(parent)) return null;
        string baseName = Path.GetFileName(full);
        string stem = StripTrailingExtension(baseName, exportKind);
        string safeName = SanitizeAeFilename(stem, "Figma", 100);

        if (exportKind == "psd") {
            string finalPsd = Path.Combine(parent, safeName + ".psd");
            if (File.Exists(finalPsd)) return Path.GetFileName(finalPsd);
            return null;
        }

        if (exportKind == "aep") {
            string targetDir = Path.Combine(parent, safeName);
            if (!Directory.Exists(targetDir)) return null;
            if (PathExists(Path.Combine(targetDir, safeName + ".aep")) ||
                PathExists(Path.Combine(targetDir, "project.aep")) ||
                PathExists(Path.Combine(targetDir, "report.json")) ||
                PathExists(Path.Combine(targetDir, "Assets"))) {
                return safeName;
            }
            return null;
        }

        if (exportKind == "web") {
            string targetDir = Path.Combine(parent, safeName);
            if (!Directory.Exists(targetDir)) return null;
            if (PathExists(Path.Combine(targetDir, "pages.json")) ||
                PathExists(Path.Combine(targetDir, "index.html")) ||
                PathExists(Path.Combine(targetDir, "style.css")) ||
                PathExists(Path.Combine(targetDir, "main.js")) ||
                PathExists(Path.Combine(targetDir, "layers.json")) ||
                PathExists(Path.Combine(targetDir, "assets"))) {
                return safeName;
            }
            return null;
        }

        return null;
    }

    private static void LoadNativeConfirmStrings(out string caption, out string bodyTemplate) {
        caption = "\u786e\u8ba4\u53e6\u5b58\u4e3a";
        bodyTemplate = "%1 \u5df2\u5b58\u5728\u3002\n\u8981\u66ff\u6362\u5b83\u5417?";
        IntPtr hMod = LoadLibrary("comdlg32.dll");
        if (hMod == IntPtr.Zero) return;
        try {
            var buf = new StringBuilder(512);
            if (LoadString(hMod, 435, buf, buf.Capacity) > 0) caption = buf.ToString();
            buf.Clear();
            if (LoadString(hMod, 257, buf, buf.Capacity) > 0) bodyTemplate = buf.ToString();
        } finally {
            FreeLibrary(hMod);
        }
    }

    private static int FindButtonTop(IntPtr dlg) {
        int minTop = -1;
        EnumChildWindows(dlg, (child, lp) => {
            var cls = new StringBuilder(32);
            GetClassName(child, cls, cls.Capacity);
            if (cls.ToString() == "Button") {
                RECT br;
                if (GetWindowRect(child, out br)) {
                    MapWindowPoints(IntPtr.Zero, dlg, ref br, 2);
                    if (minTop < 0 || br.Top < minTop) minTop = br.Top;
                }
            }
            return true;
        }, IntPtr.Zero);
        return minTop;
    }

    private static void PaintDarkBackground(IntPtr hWnd, IntPtr hdc) {
        RECT cr;
        GetClientRect(hWnd, out cr);
        int btnTop = FindButtonTop(hWnd);
        int pad = (btnTop > 0) ? Math.Max(10, (cr.Bottom - btnTop) / 4) : 0;
        int splitY = (btnTop > pad) ? (btnTop - pad) : cr.Bottom;
        RECT topRect = new RECT { Left = cr.Left, Top = cr.Top, Right = cr.Right, Bottom = splitY };
        FillRect(hdc, ref topRect, _bgBrush);
        if (splitY < cr.Bottom) {
            RECT sepRect = new RECT { Left = cr.Left, Top = splitY, Right = cr.Right, Bottom = splitY + 1 };
            FillRect(hdc, ref sepRect, _sepBrush);
            RECT botRect = new RECT { Left = cr.Left, Top = splitY + 1, Right = cr.Right, Bottom = cr.Bottom };
            FillRect(hdc, ref botRect, _footerBrush);
        }
    }

    private static IntPtr MsgBoxSubclass(IntPtr hWnd, uint uMsg, IntPtr wParam, IntPtr lParam, UIntPtr uId, UIntPtr dwRef) {
        if (uMsg == 0x0014) { // WM_ERASEBKGND
            PaintDarkBackground(hWnd, wParam);
            return (IntPtr)1;
        }
        if (uMsg == 0x000F) { // WM_PAINT
            PAINTSTRUCT ps;
            IntPtr hdc = BeginPaint(hWnd, out ps);
            PaintDarkBackground(hWnd, hdc);
            EndPaint(hWnd, ref ps);
            return IntPtr.Zero;
        }
        if (uMsg == 0x0138) { // WM_CTLCOLORSTATIC
            SetTextColor(wParam, 0x00FFFFFF);
            SetBkColor(wParam, 0x002C2C2C);
            SetBkMode(wParam, 2); // OPAQUE
            return _bgBrush;
        }
        if (uMsg == 0x0136) { // WM_CTLCOLORDLG
            SetTextColor(wParam, 0x00FFFFFF);
            SetBkColor(wParam, 0x002C2C2C);
            return _bgBrush;
        }
        if (uMsg == 0x0135) { // WM_CTLCOLORBTN
            SetTextColor(wParam, 0x00FFFFFF);
            SetBkColor(wParam, 0x00202020);
            return _footerBrush;
        }
        if (uMsg == 0x0082) { // WM_NCDESTROY
            RemoveWindowSubclass(hWnd, _subProc, uId);
        }
        return DefSubclassProc(hWnd, uMsg, wParam, lParam);
    }

    private static void CenterOverOwner(IntPtr dlg, IntPtr owner) {
        if (dlg == IntPtr.Zero || owner == IntPtr.Zero) return;
        RECT dr, or;
        if (!GetWindowRect(dlg, out dr) || !GetWindowRect(owner, out or)) return;
        int dw = dr.Right - dr.Left;
        int dh = dr.Bottom - dr.Top;
        int x = or.Left + ((or.Right - or.Left) - dw) / 2;
        int y = or.Top + ((or.Bottom - or.Top) - dh) / 2;
        IntPtr mon = MonitorFromWindow(owner, 2); // MONITOR_DEFAULTTONEAREST
        if (mon != IntPtr.Zero) {
            var mi = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
            if (GetMonitorInfo(mon, ref mi)) {
                if (x + dw > mi.rcWork.Right) x = mi.rcWork.Right - dw;
                if (y + dh > mi.rcWork.Bottom) y = mi.rcWork.Bottom - dh;
                if (x < mi.rcWork.Left) x = mi.rcWork.Left;
                if (y < mi.rcWork.Top) y = mi.rcWork.Top;
            }
        }
        SetWindowPos(dlg, IntPtr.Zero, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }

    private static void EnableImmersiveDarkTitleBar(IntPtr hWnd) {
        int dark = 1;
        try {
            if (DwmSetWindowAttribute(hWnd, 20, ref dark, 4) != 0) {
                DwmSetWindowAttribute(hWnd, 19, ref dark, 4);
            }
        } catch { }
    }

    private static IntPtr CbtCallback(int code, IntPtr wParam, IntPtr lParam) {
        if (code == 5) { // HCBT_ACTIVATE
            IntPtr hWnd = wParam;
            var cls = new StringBuilder(64);
            GetClassName(hWnd, cls, cls.Capacity);
            if (cls.ToString() == "#32770") {
                CenterOverOwner(hWnd, _ownerForCenter);
                if (_darkMode) {
                    int style = GetWindowLong(hWnd, -16); // GWL_STYLE
                    if ((style & 0x02000000) == 0) { // WS_CLIPCHILDREN
                        SetWindowLong(hWnd, -16, style | 0x02000000);
                    }
                    try { AllowDarkModeForWindow(hWnd, true); } catch { }
                    EnableImmersiveDarkTitleBar(hWnd);
                    SetWindowSubclass(hWnd, _subProc, (UIntPtr)0xF2A2, UIntPtr.Zero);
                    EnumChildWindows(hWnd, (child, lp) => {
                        var ccls = new StringBuilder(64);
                        GetClassName(child, ccls, ccls.Capacity);
                        if (ccls.ToString() == "Button") {
                            try { AllowDarkModeForWindow(child, true); } catch { }
                            try { SetWindowTheme(child, "DarkMode_Explorer", null); } catch { }
                        }
                        return true;
                    }, IntPtr.Zero);
                    RedrawWindow(hWnd, IntPtr.Zero, IntPtr.Zero, 0x0185);
                }
                if (_hook != IntPtr.Zero) {
                    UnhookWindowsHookEx(_hook);
                    _hook = IntPtr.Zero;
                }
            }
        }
        return CallNextHookEx(_hook, code, wParam, lParam);
    }

    // Displays Windows' native Confirm Save As Yes/No dialog centered on the SaveFileDialog window,
    // using the system display language (comdlg32.dll #435/#257) and matching system Light/Dark mode.
    public static bool ConfirmNativeOverwrite(uint uiThreadId, string expectedTitle, string itemName) {
        RestoreUserUiLanguage();
        IntPtr owner = FindDialogWindow(uiThreadId, expectedTitle);
        if (owner == IntPtr.Zero) owner = GetActiveWindow();
        string caption, template;
        LoadNativeConfirmStrings(out caption, out template);
        string content = template.Replace("%1", itemName);

        _darkMode = DetectSystemDarkMode();
        _ownerForCenter = owner;
        if (_darkMode) {
            _bgBrush = CreateSolidBrush(0x002C2C2C);
            _footerBrush = CreateSolidBrush(0x00202020);
            _sepBrush = CreateSolidBrush(0x003D3D3D);
            _subProc = new SubclassProc(MsgBoxSubclass);
        }
        _hookProc = new HookProc(CbtCallback);
        _hook = SetWindowsHookEx(5, _hookProc, IntPtr.Zero, GetCurrentThreadId());
        try {
            return MessageBoxW(owner, content, caption, MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2) == IDYES;
        } finally {
            if (_hook != IntPtr.Zero) { UnhookWindowsHookEx(_hook); _hook = IntPtr.Zero; }
            if (_bgBrush != IntPtr.Zero) { DeleteObject(_bgBrush); _bgBrush = IntPtr.Zero; }
            if (_footerBrush != IntPtr.Zero) { DeleteObject(_footerBrush); _footerBrush = IntPtr.Zero; }
            if (_sepBrush != IntPtr.Zero) { DeleteObject(_sepBrush); _sepBrush = IntPtr.Zero; }
        }
    }
    public static string RunSaveDialog(string title, string initialName, string filter, string defaultExt, string initialDirectory, string exportKind) {
        InitializeNativeHost();
        System.Windows.Forms.Application.EnableVisualStyles();
        uint uiThreadId = GetCurrentThreadId();
        using (var dialog = new System.Windows.Forms.SaveFileDialog()) {
            dialog.Title = title;
            dialog.FileName = initialName;
            dialog.Filter = filter;
            dialog.DefaultExt = defaultExt;
            dialog.AddExtension = !string.IsNullOrEmpty(defaultExt);
            dialog.OverwritePrompt = false;
            if (!string.IsNullOrEmpty(initialDirectory) && Directory.Exists(initialDirectory)) {
                dialog.InitialDirectory = initialDirectory;
            }
            dialog.FileOk += (sender, e) => {
                Stop();
                string conflict = FindOverwriteTarget(dialog.FileName, exportKind);
                if (conflict != null && !ConfirmNativeOverwrite(uiThreadId, title, conflict)) {
                    e.Cancel = true;
                }
            };
            StartPromote(uiThreadId, title);
            try {
                if (dialog.ShowDialog() == System.Windows.Forms.DialogResult.OK && !string.IsNullOrEmpty(dialog.FileName)) {
                    return dialog.FileName;
                }
                return null;
            } finally {
                Stop();
            }
        }
    }
}
'@ -ReferencedAssemblies System.Windows.Forms

if (-not $InitialName) { $InitialName = $env:F2A_WEB_INITIAL_NAME }
if (-not $InitialName) { $InitialName = 'Figma' }
if (-not $InitialDirectory) { $InitialDirectory = $env:F2A_WEB_INITIAL_DIR }

$dialogTitle = if ($env:F2A_WEB_DIALOG_TITLE) {
    $env:F2A_WEB_DIALOG_TITLE
} else {
    [System.Text.RegularExpressions.Regex]::Unescape('\u4fdd\u5b58 HTML \u524d\u7aef\u9875\u9762\u6587\u4ef6\u5939')
}

$dialogFilter = if ($env:F2A_WEB_DIALOG_FILTER) {
    $env:F2A_WEB_DIALOG_FILTER
} else {
    [System.Text.RegularExpressions.Regex]::Unescape('HTML \u9875\u9762\u6587\u4ef6\u5939 (*.html)|*.html')
}

$exportKind = if ($env:F2A_WEB_EXPORT_KIND) {
    $env:F2A_WEB_EXPORT_KIND.ToLowerInvariant()
} elseif ($dialogFilter -match '\*\.psd\b') {
    'psd'
} elseif ($dialogFilter -match '\*\.aep\b') {
    'aep'
} else {
    'web'
}

$defaultExt = if ($env:F2A_WEB_DEFAULT_EXT) {
    $env:F2A_WEB_DEFAULT_EXT.TrimStart('.')
} elseif ($dialogFilter -match '\|\*\.([a-zA-Z0-9]+)(?:;|$|\|)') {
    $Matches[1].ToLowerInvariant()
} elseif ($dialogFilter -match '\|\*(?:;|$|\|)') {
    ''
} elseif ($exportKind -eq 'psd') {
    'psd'
} elseif ($exportKind -eq 'aep') {
    'aep'
} else {
    'html'
}

function ConvertTo-AsciiJson($Payload) {
    $json = $Payload | ConvertTo-Json -Compress
    return [System.Text.RegularExpressions.Regex]::Replace($json, '[^\x00-\x7F]', {
        param($match)
        '\u' + ([int][char]$match.Value).ToString('x4')
    })
}

if ($DryRun) {
    [F2ADialogTopMost]::InitializeNativeHost()
    $uiThreadId = [F2ADialogTopMost]::GetCurrentThreadId()
    Write-Output (ConvertTo-AsciiJson @{
        directory = $InitialName
        title = $dialogTitle
        filter = $dialogFilter
        defaultExt = $defaultExt
        overwritePrompt = $true
        exportKind = $exportKind
        cancelled = $null
        topmostReady = ($uiThreadId -gt 0)
    })
    return
}

$selected = [F2ADialogTopMost]::RunSaveDialog($dialogTitle, $InitialName, $dialogFilter, $defaultExt, $InitialDirectory, $exportKind)
Write-Output (ConvertTo-AsciiJson @{ directory = $selected })
