"""Exercise the real Windows Save As dialog, cancellation, and native overwrite prompt."""
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time

root = Path(__file__).resolve().parents[1]
ps_script = root / 'scripts/web/choose-web-destination.ps1'
py_script = root / 'scripts/aep/choose-destination.py'
powershell = os.path.join(os.environ.get('SystemRoot', r'C:\Windows'), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

user32 = ctypes.windll.user32
callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
user32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.IsWindowVisible.argtypes = [wintypes.HWND]
user32.IsWindowVisible.restype = wintypes.BOOL
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.GetWindowThreadProcessId.restype = wintypes.DWORD


def text(hwnd):
    result = ctypes.create_unicode_buffer(512)
    user32.GetWindowTextW(hwnd, result, len(result))
    return result.value


def class_name(hwnd):
    result = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, result, len(result))
    return result.value


def find_visible_dialogs(title_filter=None, exclude=None):
    exclude = exclude or set()
    dialogs = []

    @callback
    def enum_cb(hwnd, _):
        if hwnd in exclude or not user32.IsWindowVisible(hwnd):
            return True
        if class_name(hwnd) != '#32770':
            return True
        title = text(hwnd)
        if title_filter is None or title == title_filter:
            dialogs.append((hwnd, title))
        return True

    user32.EnumWindows(enum_cb, 0)
    return dialogs


def find_child_edit(hwnd):
    edits = []

    @callback
    def enum_cb(child, _):
        if class_name(child) == 'Edit':
            edits.append(child)
        return True

    user32.EnumChildWindows(hwnd, enum_cb, 0)
    return edits[0] if edits else None


def find_confirm_dialog(save_hwnd):
    save_pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(save_hwnd, ctypes.byref(save_pid))
    found = []

    @callback
    def enum_cb(hwnd, _):
        if hwnd == save_hwnd or not user32.IsWindowVisible(hwnd):
            return True
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value == save_pid.value and class_name(hwnd) == '#32770':
            found.append(hwnd)
        return True

    user32.EnumWindows(enum_cb, 0)
    return found[0] if found else None


def list_buttons(hwnd):
    buttons = []

    @callback
    def enum_cb(child, _):
        if class_name(child) == 'Button':
            buttons.append((child, text(child)))
        return True

    user32.EnumChildWindows(hwnd, enum_cb, 0)
    return buttons


def click_confirm_button(prompt_hwnd, accept):
    buttons = list_buttons(prompt_hwnd)
    assert len(buttons) == 2, f'Expected Yes/No buttons, got {[label for _, label in buttons]}'
    target = None
    for btn_hwnd, label in buttons:
        clean = label.replace('&', '').strip().lower()
        if accept and (clean.startswith('yes') or clean.startswith('是')):
            target = btn_hwnd
            break
        if (not accept) and (clean.startswith('no') or clean.startswith('否')):
            target = btn_hwnd
            break
    if target is None:
        target = buttons[0][0] if accept else buttons[1][0]
    user32.PostMessageW(target, 0x00F5, 0, 0)  # BM_CLICK
    return [label for _, label in buttons]


def capture_pair(save_hwnd, prompt_hwnd, out_path):
    ps_code = r'''
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class ShotCap {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
    private static Bitmap CaptureCropped(IntPtr hwnd, out RECT frame) {
        RECT win;
        GetWindowRect(hwnd, out win);
        if (DwmGetWindowAttribute(hwnd, 9, out frame, Marshal.SizeOf(typeof(RECT))) != 0) frame = win;
        int w = Math.Max(1, win.Right - win.Left);
        int h = Math.Max(1, win.Bottom - win.Top);
        using (var raw = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
            using (var g = Graphics.FromImage(raw)) {
                IntPtr hdc = g.GetHdc();
                try { if (!PrintWindow(hwnd, hdc, 2)) PrintWindow(hwnd, hdc, 0); }
                finally { g.ReleaseHdc(hdc); }
            }
            int cx = Math.Max(0, frame.Left - win.Left);
            int cy = Math.Max(0, frame.Top - win.Top);
            int cw = Math.Min(w - cx, Math.Max(1, frame.Right - frame.Left));
            int ch = Math.Min(h - cy, Math.Max(1, frame.Bottom - frame.Top));
            return raw.Clone(new Rectangle(cx, cy, cw, ch), PixelFormat.Format32bppArgb);
        }
    }
    public static void Save(IntPtr bg, IntPtr fg, string path) {
        IntPtr prev = SetThreadDpiAwarenessContext(new IntPtr(-4));
        try {
            RECT f1, f2;
            using (var b1 = CaptureCropped(bg, out f1))
            using (var b2 = CaptureCropped(fg, out f2)) {
                int left = Math.Min(f1.Left, f2.Left);
                int top = Math.Min(f1.Top, f2.Top);
                int right = Math.Max(f1.Right, f2.Right);
                int bottom = Math.Max(f1.Bottom, f2.Bottom);
                using (var canvas = new Bitmap(Math.Max(1, right - left), Math.Max(1, bottom - top), PixelFormat.Format32bppArgb))
                using (var g = Graphics.FromImage(canvas)) {
                    g.Clear(Color.FromArgb(24, 24, 24));
                    g.DrawImageUnscaled(b1, f1.Left - left, f1.Top - top);
                    g.DrawImageUnscaled(b2, f2.Left - left, f2.Top - top);
                    canvas.Save(path, ImageFormat.Png);
                }
            }
        } finally {
            if (prev != IntPtr.Zero) SetThreadDpiAwarenessContext(prev);
        }
    }
}
'@ -ReferencedAssemblies System.Drawing
[ShotCap]::Save([IntPtr][long]$env:F2A_SHOT_BG, [IntPtr][long]$env:F2A_SHOT_FG, $env:F2A_SHOT_OUT)
'''
    subprocess.run(
        [powershell, '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps_code],
        check=True, capture_output=True, text=True,
        env={**os.environ, 'F2A_SHOT_BG': str(save_hwnd), 'F2A_SHOT_FG': str(prompt_hwnd), 'F2A_SHOT_OUT': str(out_path)},
        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))


def run_picker(cmd, env, title, action):
    errors = []
    before = {h for h, _ in find_visible_dialogs(title)}
    proc = subprocess.Popen(
        cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env,
        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))

    def interact():
        save_hwnd = None
        try:
            for _ in range(80):
                matches = find_visible_dialogs(title, exclude=before)
                if matches:
                    save_hwnd = matches[0][0]
                    break
                time.sleep(0.1)
            if not save_hwnd:
                raise AssertionError(f'Save dialog {title!r} not found')
            for _ in range(40):
                edit = find_child_edit(save_hwnd)
                if edit and text(edit):
                    break
                time.sleep(0.05)
            time.sleep(0.25)
            action(save_hwnd)
        except Exception as exc:
            errors.append(str(exc))
            if save_hwnd:
                prompt = find_confirm_dialog(save_hwnd)
                if prompt:
                    try:
                        click_confirm_button(prompt, accept=False)
                    except Exception:
                        user32.PostMessageW(prompt, 0x0010, 0, 0)
                user32.PostMessageW(save_hwnd, 0x0111, 2, 0)

    worker = threading.Thread(target=interact, daemon=True)
    worker.start()
    try:
        stdout, stderr = proc.communicate(timeout=20)
    except subprocess.TimeoutExpired:
        subprocess.run(['taskkill', '/PID', str(proc.pid), '/T', '/F'],
                       capture_output=True, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        proc.wait(timeout=5)
        worker.join(2)
        raise AssertionError(f'Picker timed out (errors={errors})')
    worker.join(5)
    assert not worker.is_alive()
    assert not errors, f'errors={errors} rc={proc.returncode} stdout={stdout!r} stderr={stderr!r}'
    assert proc.returncode == 0, f'rc={proc.returncode} stderr={stderr}'
    return json.loads(stdout.strip())['directory']


def wait_for_confirm(save_hwnd):
    for _ in range(60):
        prompt = find_confirm_dialog(save_hwnd)
        if prompt:
            time.sleep(0.25)
            return prompt
        time.sleep(0.1)
    raise AssertionError('Native Confirm Save As prompt did not appear')


shot_dir = None
if '--screenshot-dir' in sys.argv:
    idx = sys.argv.index('--screenshot-dir')
    shot_dir = Path(sys.argv[idx + 1])
    shot_dir.mkdir(parents=True, exist_ok=True)

with tempfile.TemporaryDirectory(prefix='f2a-dest-test-') as tmp:
    tmp_path = Path(tmp)

    # 1. Custom Unicode filename via choose-destination.py
    def rename_and_save(save_hwnd):
        edit = find_child_edit(save_hwnd)
        assert edit, 'Filename edit box not found'
        val = ctypes.c_wchar_p('自定义 工程.aep')
        user32.SendMessageW(edit, 0x000C, 0, ctypes.cast(val, ctypes.c_void_p).value)
        user32.PostMessageW(save_hwnd, 0x0111, 1, 0)

    env_aep = {**os.environ, 'PYTHONUTF8': '1', 'F2A_WEB_INITIAL_DIR': str(tmp_path)}
    result = run_picker(
        [sys.executable, str(py_script), 'Original Selection'],
        env_aep, '保存 AEP 工程文件夹', rename_and_save)
    assert Path(result).name == '自定义 工程.aep', result

    # 2. Cancel returns null
    def cancel_dialog(save_hwnd):
        user32.PostMessageW(save_hwnd, 0x0111, 2, 0)

    cancelled = run_picker(
        [sys.executable, str(py_script), 'Original Selection'],
        env_aep, '保存 AEP 工程文件夹', cancel_dialog)
    assert cancelled is None, cancelled

    # 3. Existing AEP folder triggers native Confirm Save As (Yes/No); No stays open so user can rename
    existing_aep_dir = tmp_path / 'Existing_Card'
    existing_aep_dir.mkdir()
    (existing_aep_dir / 'Existing_Card.aep').write_text('OLD_AEP', encoding='utf-8')
    aep_buttons = []

    def decline_then_rename_aep(save_hwnd):
        user32.PostMessageW(save_hwnd, 0x0111, 1, 0)
        prompt = wait_for_confirm(save_hwnd)
        if shot_dir:
            capture_pair(save_hwnd, prompt, shot_dir / 'confirm-aep-overwrite.png')
        aep_buttons.extend(click_confirm_button(prompt, accept=False))
        time.sleep(0.35)
        assert user32.IsWindowVisible(save_hwnd), 'Save dialog must stay open after clicking No'
        edit = find_child_edit(save_hwnd)
        val = ctypes.c_wchar_p('Existing_Card_v2.aep')
        user32.SendMessageW(edit, 0x000C, 0, ctypes.cast(val, ctypes.c_void_p).value)
        user32.PostMessageW(save_hwnd, 0x0111, 1, 0)

    renamed = run_picker(
        [sys.executable, str(py_script), 'Existing_Card'],
        env_aep, '保存 AEP 工程文件夹', decline_then_rename_aep)
    assert Path(renamed).name == 'Existing_Card_v2.aep', renamed
    assert len(aep_buttons) == 2, aep_buttons

    # 4. Existing AEP folder: clicking Yes confirms overwrite
    def confirm_yes(save_hwnd):
        user32.PostMessageW(save_hwnd, 0x0111, 1, 0)
        prompt = wait_for_confirm(save_hwnd)
        click_confirm_button(prompt, accept=True)

    confirmed_aep = run_picker(
        [sys.executable, str(py_script), 'Existing_Card'],
        env_aep, '保存 AEP 工程文件夹', confirm_yes)
    assert Path(confirmed_aep).name == 'Existing_Card.aep', confirmed_aep

    # 5. Existing HTML folder triggers native Confirm Save As (Yes/No)
    existing_web_dir = tmp_path / 'Landing_Page'
    existing_web_dir.mkdir()
    (existing_web_dir / 'index.html').write_text('<html>old</html>', encoding='utf-8')
    env_web = {
        **os.environ,
        'F2A_WEB_INITIAL_DIR': str(tmp_path),
        'F2A_WEB_INITIAL_NAME': 'Landing_Page.html',
        'F2A_WEB_DIALOG_TITLE': '保存 HTML 前端页面文件夹',
        'F2A_WEB_DIALOG_FILTER': 'HTML 页面文件夹 (*.html)|*.html',
        'F2A_WEB_DEFAULT_EXT': 'html',
        'F2A_WEB_EXPORT_KIND': 'web',
    }
    confirmed_web = run_picker(
        [powershell, '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', str(ps_script)],
        env_web, '保存 HTML 前端页面文件夹', confirm_yes)
    assert Path(confirmed_web).name == 'Landing_Page.html', confirmed_web

    # 6. Existing PSD file triggers Windows built-in SaveFileDialog OverwritePrompt (Yes/No)
    existing_psd = tmp_path / 'Hero_Banner.psd'
    existing_psd.write_text('OLD_PSD', encoding='utf-8')
    env_psd = {
        **os.environ,
        'F2A_WEB_INITIAL_DIR': str(tmp_path),
        'F2A_WEB_INITIAL_NAME': 'Hero_Banner.psd',
        'F2A_WEB_DIALOG_TITLE': '保存 PSD 文件',
        'F2A_WEB_DIALOG_FILTER': 'Photoshop 文件 (*.psd)|*.psd',
        'F2A_WEB_DEFAULT_EXT': 'psd',
        'F2A_WEB_EXPORT_KIND': 'psd',
    }
    psd_buttons = []

    def confirm_psd_yes(save_hwnd):
        user32.PostMessageW(save_hwnd, 0x0111, 1, 0)
        prompt = wait_for_confirm(save_hwnd)
        if shot_dir:
            capture_pair(save_hwnd, prompt, shot_dir / 'confirm-psd-overwrite.png')
        psd_buttons.extend(click_confirm_button(prompt, accept=True))

    confirmed_psd = run_picker(
        [powershell, '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', str(ps_script)],
        env_psd, '保存 PSD 文件', confirm_psd_yes)
    assert Path(confirmed_psd).name == 'Hero_Banner.psd', confirmed_psd
    assert len(psd_buttons) == 2, psd_buttons

print('PASS: real Windows Save As accepts Unicode name, cancels cleanly, and shows native Yes/No Confirm Save As prompt for existing AEP folders, HTML folders, and PSD files')
