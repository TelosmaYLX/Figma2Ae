param(
    [string]$InitialName = '',
    [string]$InitialDirectory = '',
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public static class F2ADialogTopMost {
    private delegate bool EnumThreadProc(IntPtr hWnd, IntPtr lParam);
    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 1)]
    private struct TASKDIALOGCONFIG {
        public uint cbSize;
        public IntPtr hwndParent;
        public IntPtr hInstance;
        public uint dwFlags;
        public uint dwCommonButtons;
        [MarshalAs(UnmanagedType.LPWStr)] public string pszWindowTitle;
        public IntPtr pszMainIcon;
        [MarshalAs(UnmanagedType.LPWStr)] public string pszMainInstruction;
        [MarshalAs(UnmanagedType.LPWStr)] public string pszContent;
        public uint cButtons;
        public IntPtr pButtons;
        public int nDefaultButton;
        public uint cRadioButtons;
        public IntPtr pRadioButtons;
        public int nDefaultRadioButton;
        [MarshalAs(UnmanagedType.LPWStr)] public string pszVerificationText;
        [MarshalAs(UnmanagedType.LPWStr)] public string pszExpandedInformation;
        [MarshalAs(UnmanagedType.LPWStr)] public string pszExpandedControlText;
        [MarshalAs(UnmanagedType.LPWStr)] public string pszCollapsedControlText;
        public IntPtr pszFooterIcon;
        [MarshalAs(UnmanagedType.LPWStr)] public string pszFooter;
        public IntPtr pfCallback;
        public IntPtr lpCallbackData;
        public uint cxWidth;
    }

    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr LoadLibrary(string lpFileName);
    [DllImport("kernel32.dll")] private static extern bool FreeLibrary(IntPtr hModule);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int LoadString(IntPtr hInstance, uint uID, StringBuilder lpBuffer, int cchBufferMax);
    [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint threadId, EnumThreadProc cb, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int maxCount);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern IntPtr SetActiveWindow(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int MessageBoxW(IntPtr hWnd, string lpText, string lpCaption, uint uType);
    [DllImport("comctl32.dll", CharSet = CharSet.Unicode)] private static extern int TaskDialogIndirect(ref TASKDIALOGCONFIG pTaskConfig, out int pnButton, out int pnRadioButton, out bool pfVerificationFlagChecked);

    private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_SHOWWINDOW = 0x0040;
    private const int SW_SHOWNORMAL = 1;
    private const int SW_RESTORE = 9;
    private const uint TDF_POSITION_RELATIVE_TO_WINDOW = 0x00001000;
    private const uint TDCBF_YES_BUTTON = 0x0002;
    private const uint TDCBF_NO_BUTTON = 0x0004;
    private const int IDYES = 6;
    private const int IDNO = 7;
    private const uint MB_YESNO = 0x00000004;
    private const uint MB_ICONWARNING = 0x00000030;
    private const uint MB_DEFBUTTON2 = 0x00000100;

    private static readonly Regex WindowsReserved = new Regex(@"[<>:""/\\|?*\x00-\x1f]", RegexOptions.Compiled);
    private static readonly Regex ReservedDevice = new Regex(@"^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9\u00B9\u00B2\u00B3]|LPT[1-9\u00B9\u00B2\u00B3]) *(?:\.|$)", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static volatile bool _stop = false;

    public static void Reset() { _stop = false; }
    public static void Stop() { _stop = true; }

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

    // Returns the display name that will be overwritten when SaveFileDialog's own FOS_OVERWRITEPROMPT
    // could not see it (existing AEP/HTML project folder, or sanitized PSD filename). Returns null
    // if no prompt is needed or if Windows already prompted for the exact selected file.
    public static string FindUnpromptedConflict(string selectedPath, string exportKind) {
        if (string.IsNullOrEmpty(selectedPath)) return null;
        string full = Path.GetFullPath(selectedPath);
        if (File.Exists(full)) return null; // SaveFileDialog's built-in OverwritePrompt already confirmed this file.
        string parent = Path.GetDirectoryName(full);
        if (string.IsNullOrEmpty(parent)) return null;
        string baseName = Path.GetFileName(full);
        string stem = StripTrailingExtension(baseName, exportKind);
        string safeName = SanitizeAeFilename(stem, "Figma", 100);

        if (exportKind == "psd") {
            string finalPsd = Path.Combine(parent, safeName + ".psd");
            if (!string.Equals(finalPsd, full, StringComparison.OrdinalIgnoreCase) && File.Exists(finalPsd)) {
                return Path.GetFileName(finalPsd);
            }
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
            if (PathExists(Path.Combine(targetDir, "index.html")) ||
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
        bodyTemplate = "%1 \u5df2\u5b58\u5728\u3002\n\u8981\u66ff\u6362\u5b83\u5417\uff1f";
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

    // Displays Windows' native Confirm Save As TaskDialog (identical to FOS_OVERWRITEPROMPT)
    // modally attached to the SaveFileDialog window.
    public static bool ConfirmNativeOverwrite(uint uiThreadId, string expectedTitle, string itemName) {
        IntPtr owner = FindDialogWindow(uiThreadId, expectedTitle);
        string caption, template;
        LoadNativeConfirmStrings(out caption, out template);
        string content = template.Replace("%1", itemName);
        try {
            var cfg = new TASKDIALOGCONFIG();
            cfg.cbSize = (uint)Marshal.SizeOf(typeof(TASKDIALOGCONFIG));
            cfg.hwndParent = owner;
            cfg.dwFlags = TDF_POSITION_RELATIVE_TO_WINDOW;
            cfg.dwCommonButtons = TDCBF_YES_BUTTON | TDCBF_NO_BUTTON;
            cfg.pszWindowTitle = caption;
            cfg.pszMainIcon = new IntPtr(unchecked((ushort)(-1))); // TD_WARNING_ICON
            cfg.pszContent = content;
            cfg.nDefaultButton = IDNO;
            int pressed, radio;
            bool verified;
            int hr = TaskDialogIndirect(ref cfg, out pressed, out radio, out verified);
            if (hr == 0) return pressed == IDYES;
        } catch {
            // Fall back to Win32 MessageBoxW if TaskDialogIndirect is unavailable.
        }
        return MessageBoxW(owner, content, caption, MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2) == IDYES;
    }
}
'@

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

$dialog = New-Object System.Windows.Forms.SaveFileDialog
$dialog.Title = $dialogTitle
$dialog.FileName = $InitialName
$dialog.Filter = $dialogFilter
$dialog.DefaultExt = $defaultExt
$dialog.AddExtension = [bool]$defaultExt
$dialog.OverwritePrompt = $true
if ($InitialDirectory -and (Test-Path -LiteralPath $InitialDirectory -PathType Container)) {
    $dialog.InitialDirectory = $InitialDirectory
}

$uiThreadId = [F2ADialogTopMost]::GetCurrentThreadId()

$dialog.add_FileOk({
    param($sender, $eventArgs)
    [F2ADialogTopMost]::Stop()
    $conflict = [F2ADialogTopMost]::FindUnpromptedConflict($sender.FileName, $exportKind)
    if ($conflict) {
        if (-not [F2ADialogTopMost]::ConfirmNativeOverwrite($uiThreadId, $dialogTitle, $conflict)) {
            $eventArgs.Cancel = $true
        }
    }
})

try {
    if ($DryRun) {
        Write-Output (ConvertTo-AsciiJson @{
            directory = $dialog.FileName
            title = $dialog.Title
            filter = $dialog.Filter
            defaultExt = $dialog.DefaultExt
            overwritePrompt = $dialog.OverwritePrompt
            exportKind = $exportKind
            cancelled = $null
            topmostReady = ($uiThreadId -gt 0)
        })
        return
    }
    $null = [F2ADialogTopMost]::StartPromote($uiThreadId, $dialogTitle)
    $result = $dialog.ShowDialog()
    if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.FileName) {
        Write-Output (ConvertTo-AsciiJson @{ directory = $dialog.FileName })
    } else {
        Write-Output (ConvertTo-AsciiJson @{ directory = $null })
    }
} finally {
    [F2ADialogTopMost]::Stop()
    $dialog.Dispose()
}
