# -*- coding: utf-8 -*-
"""Windowless Windows logon launcher for the F2A local export service (port 7366).

Intended to run via `.venv-aep/Scripts/pythonw.exe` (or `runtime/python/pythonw.exe`)
from HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run.
Spawns `node.exe scripts/aep-server.cjs` detached with CREATE_NO_WINDOW and exits
immediately so no idle Python process stays resident or locks `.venv-aep`.
"""

import argparse
import ctypes
import datetime
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

WAIT_OBJECT_0 = 0x00000000
WAIT_ABANDONED = 0x00000080
CREATE_NO_WINDOW = 0x08000000
CREATE_NEW_PROCESS_GROUP = 0x00000200


def parse_args(argv):
    script_dir = os.path.dirname(os.path.abspath(__file__))
    default_root = os.path.dirname(script_dir)
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('--project-root', default=default_root)
    parser.add_argument('--server', default=None)
    parser.add_argument('--node', default=None)
    parser.add_argument('--port', type=int, default=7366)
    parser.add_argument('--log-dir', default=None)
    parser.add_argument('--keep-logs', type=int, default=10)
    parser.add_argument('--wait-seconds', type=float, default=10.0)
    parser.add_argument('--mutex-name', default='Local\\F2A-AEP-Start')
    args, _ = parser.parse_known_args(argv)
    args.project_root = os.path.abspath(args.project_root)
    if not args.server:
        args.server = os.path.join(args.project_root, 'scripts', 'aep-server.cjs')
    else:
        args.server = os.path.abspath(args.server)
    return args


def is_service_healthy(port, timeout=1.0):
    url = 'http://127.0.0.1:{}/health'.format(port)
    # Bypass system HTTP/PAC proxies so loopback health checks never fail behind a corporate proxy.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(url, timeout=timeout) as response:
            if getattr(response, 'status', 200) != 200:
                return False
            data = json.loads(response.read().decode('utf-8', 'replace'))
            return data.get('service') == 'f2a-aep' and data.get('version') == 3
    except Exception:
        return False


def is_writable_dir(directory):
    try:
        os.makedirs(directory, exist_ok=True)
        probe = os.path.join(directory, '.f2a-write-' + uuid.uuid4().hex)
        with open(probe, 'wb') as handle:
            handle.write(b'')
        os.remove(probe)
        return True
    except OSError:
        return False


def resolve_log_dir(project_root, explicit_dir):
    candidates = []
    if explicit_dir:
        candidates.append(os.path.abspath(explicit_dir))
    candidates.append(os.path.join(project_root, 'artifacts', 'aep-service'))
    local_app_data = os.environ.get('LOCALAPPDATA')
    if local_app_data:
        candidates.append(os.path.join(local_app_data, 'F2A', 'logs'))
    candidates.append(os.path.join(tempfile.gettempdir(), 'F2A', 'logs'))
    for directory in candidates:
        if is_writable_dir(directory):
            return directory
    return tempfile.gettempdir()


def rotate_logs(log_dir, port, keep_runs):
    if keep_runs < 1:
        return
    prefix = 'service-{}-'.format(port)
    runs = {}
    try:
        entries = list(os.scandir(log_dir))
    except OSError:
        return
    for entry in entries:
        if not entry.is_file():
            continue
        name = entry.name
        if not name.startswith(prefix):
            continue
        if name.endswith('.out.log'):
            run_id = name[:-8]
        elif name.endswith('.err.log'):
            run_id = name[:-8]
        else:
            continue
        try:
            mtime = entry.stat().st_mtime
        except OSError:
            mtime = 0.0
        bucket = runs.setdefault(run_id, {'mtime': 0.0, 'files': []})
        if mtime > bucket['mtime']:
            bucket['mtime'] = mtime
        bucket['files'].append(entry.path)

    # Leave space for the new run that is about to be created.
    keep_existing = max(0, keep_runs - 1)
    ordered = sorted(runs.items(), key=lambda item: item[1]['mtime'], reverse=True)
    for _, bucket in ordered[keep_existing:]:
        for filepath in bucket['files']:
            try:
                os.remove(filepath)
            except OSError:
                pass


def resolve_node(project_root, explicit_node):
    if explicit_node and os.path.isfile(explicit_node):
        return os.path.abspath(explicit_node)
    bundled = os.path.join(project_root, 'runtime', 'node', 'node.exe')
    if os.path.isfile(bundled):
        return bundled
    found = shutil.which('node')
    if found:
        return found
    return 'node'


class NamedMutex:
    def __init__(self, name):
        self.name = name
        self.handle = None
        self.acquired = False
        self._kernel32 = None

    def acquire(self, timeout_ms=60000):
        if os.name != 'nt' or not self.name:
            return True
        kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel32.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_bool, ctypes.c_wchar_p]
        kernel32.CreateMutexW.restype = ctypes.c_void_p
        kernel32.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        kernel32.WaitForSingleObject.restype = ctypes.c_uint32
        kernel32.ReleaseMutex.argtypes = [ctypes.c_void_p]
        kernel32.ReleaseMutex.restype = ctypes.c_bool
        kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
        kernel32.CloseHandle.restype = ctypes.c_bool
        self._kernel32 = kernel32
        handle = kernel32.CreateMutexW(None, False, self.name)
        if not handle:
            return True
        self.handle = handle
        result = kernel32.WaitForSingleObject(handle, int(timeout_ms))
        if result in (WAIT_OBJECT_0, WAIT_ABANDONED):
            self.acquired = True
            return True
        return False

    def release(self):
        if self._kernel32 and self.handle:
            if self.acquired:
                try:
                    self._kernel32.ReleaseMutex(self.handle)
                except Exception:
                    pass
                self.acquired = False
            try:
                self._kernel32.CloseHandle(self.handle)
            except Exception:
                pass
            self.handle = None


def write_launcher_error(log_dir, message):
    try:
        os.makedirs(log_dir, exist_ok=True)
        stamp = datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        path = os.path.join(log_dir, 'autostart.err.log')
        with open(path, 'a', encoding='utf-8') as handle:
            handle.write('[{}] {}\n'.format(stamp, message))
    except OSError:
        pass


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)
    if is_service_healthy(args.port):
        return 0

    mutex = NamedMutex(args.mutex_name)
    if not mutex.acquire(60000):
        return 1
    log_dir = None
    try:
        if is_service_healthy(args.port):
            return 0
        log_dir = resolve_log_dir(args.project_root, args.log_dir)
        if not os.path.isfile(args.server):
            write_launcher_error(log_dir, 'Missing server script: ' + args.server)
            return 2

        rotate_logs(log_dir, args.port, args.keep_logs)
        stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')[:19]
        run_name = 'service-{}-{}'.format(args.port, stamp)
        out_path = os.path.join(log_dir, run_name + '.out.log')
        err_path = os.path.join(log_dir, run_name + '.err.log')

        node_exe = resolve_node(args.project_root, args.node)
        command = [node_exe, args.server]
        env = os.environ.copy()
        if args.port != 7366:
            env['F2A_AEP_PORT'] = str(args.port)

        creationflags = 0
        if os.name == 'nt':
            creationflags = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP

        out_handle = open(out_path, 'wb')
        err_handle = open(err_path, 'wb')
        try:
            proc = subprocess.Popen(
                command,
                cwd=args.project_root,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=out_handle,
                stderr=err_handle,
                close_fds=True,
                creationflags=creationflags,
            )
        finally:
            out_handle.close()
            err_handle.close()

        deadline = time.monotonic() + max(0.5, args.wait_seconds)
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                return 3
            if is_service_healthy(args.port, timeout=0.5):
                return 0
            time.sleep(0.2)
        return 0 if is_service_healthy(args.port, timeout=0.5) else 4
    except Exception as exc:
        if log_dir is None:
            log_dir = resolve_log_dir(args.project_root, args.log_dir)
        write_launcher_error(log_dir, 'Failed to start F2A export service: ' + str(exc))
        return 5
    finally:
        mutex.release()


if __name__ == '__main__':
    sys.exit(main())
