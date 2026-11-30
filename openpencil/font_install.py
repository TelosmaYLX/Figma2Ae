#!/usr/bin/env python3

import argparse
import ctypes
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont


def read_manifest(path):
    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def name_value(font, name_id):
    if "name" not in font:
        return ""
    records = [record for record in font["name"].names if record.nameID == name_id]
    records.sort(key=lambda record: (
        0 if record.platformID == 3 else 1,
        0 if record.langID == 0x409 else 1,
    ))
    for record in records:
        try:
            value = record.toUnicode().strip()
        except Exception:
            continue
        if value:
            return value
    return ""


def font_names(font):
    family = name_value(font, 16) or name_value(font, 1)
    style = name_value(font, 17) or name_value(font, 2) or "Regular"
    full = name_value(font, 4) or ((family + " " + style).strip())
    postscript = name_value(font, 6) or full.replace(" ", "-")
    return {
        "family": family or full,
        "style": style,
        "fullName": full,
        "postScriptName": postscript,
    }


def safe_filename(value):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "-", str(value or "font")).strip(" .")
    return name[:160] or "font"


def save_sfnt(font, target):
    font.flavor = None
    font.recalcTimestamp = False
    font.save(target, reorderTables=False)
    font.close()


def static_font(font, job):
    if "fvar" not in font:
        return font
    axes = {}
    for axis in font["fvar"].axes:
        value = axis.defaultValue
        if axis.axisTag == "wght":
            value = job.get("weight") or value
        elif axis.axisTag == "ital":
            value = 1 if job.get("italic") else 0
        elif axis.axisTag == "slnt" and job.get("italic"):
            value = axis.minValue
        value = max(axis.minValue, min(axis.maxValue, value))
        axes[axis.axisTag] = value
    instanced = instantiateVariableFont(font, axes, inplace=False, updateFontNames=True)
    font.close()
    return instanced


def patch_font_names(font, family, style):
    family = str(family or "").strip()
    style = str(style or "Regular").strip() or "Regular"
    if not family:
        return
    full = family + " " + style
    postscript = re.sub(r"[^A-Za-z0-9-]", "", family + "-" + style)
    if not postscript:
        postscript = "F2A-" + hashlib.sha256(full.encode("utf-8")).hexdigest()[:12]
    postscript = postscript[:63]
    if "name" not in font:
        return
    name = font["name"]
    ids = {1, 2, 4, 6, 16, 17, 21, 22}
    name.names = [record for record in name.names if record.nameID not in ids]
    values = {
        1: family,
        2: style,
        4: full,
        6: postscript,
        16: family,
        17: style,
        21: family,
        22: style,
    }
    for name_id, value in values.items():
        name.setName(value, name_id, 3, 1, 0x409)
        name.setName(value, name_id, 0, 3, 0)


def open_job_font(job, work_dir):
    files = [Path(item["path"]) for item in job.get("files", []) if item.get("path")]
    if not files:
        raise ValueError("没有字体文件")
    if len(files) == 1:
        return TTFont(files[0], lazy=False), False
    try:
        merged = Merger().merge([str(file) for file in files])
    except Exception as error:
        raise ValueError("字体子集合并失败：" + str(error)) from error
    return merged, True


def install_dir(convert_only):
    override = os.environ.get("F2A_FONT_INSTALL_DIR")
    if override:
        return Path(override).expanduser()
    if convert_only:
        return Path(tempfile.mkdtemp(prefix="f2a-font-output-"))
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "Microsoft" / "Windows" / "Fonts"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Fonts"
    return Path.home() / ".local" / "share" / "fonts"


def register_windows(path):
    try:
        import winreg
        key_path = r"Software\Microsoft\Windows NT\CurrentVersion\Fonts"
        key = winreg.CreateKeyEx(
            winreg.HKEY_CURRENT_USER,
            key_path,
            0,
            winreg.KEY_READ | winreg.KEY_WRITE,
        )
        try:
            winreg.SetValueEx(key, path["valueName"], 0, winreg.REG_SZ, path["filename"])
        finally:
            winreg.CloseKey(key)
    except Exception:
        pass
    try:
        ctypes.windll.gdi32.AddFontResourceW(str(path["path"]))
        result = ctypes.c_size_t()
        ctypes.windll.user32.SendMessageTimeoutW(
            0xFFFF,
            0x001D,
            0,
            0,
            0x0002,
            1000,
            ctypes.byref(result),
        )
    except Exception:
        pass


def refresh_font_cache(directory):
    if sys.platform == "win32":
        return
    command = "fc-cache" if sys.platform != "darwin" else None
    if command and shutil.which(command):
        subprocess.run([command, "-f", str(directory)], check=False)


def install_job(job, target_dir, convert_only):
    work_dir = Path(tempfile.mkdtemp(prefix="f2a-font-convert-"))
    font = None
    try:
        font, merged = open_job_font(job, work_dir)
        font = static_font(font, job)
        patch_font_names(font, job.get("family"), job.get("style"))
        names = font_names(font)
        extension = ".otf" if font.sfntVersion == "OTTO" else ".ttf"
        base = safe_filename(names["postScriptName"] or names["fullName"])
        target = target_dir / (base + extension)
        staged = work_dir / ("converted" + extension)
        save_sfnt(font, staged)
        font = None
        digest = sha256_file(staged)
        status = "installed"
        if target.exists():
            if sha256_file(target) == digest:
                status = "unchanged"
                staged.unlink(missing_ok=True)
            else:
                target = target_dir / (base + "-" + digest[:8] + extension)
        target_dir.mkdir(parents=True, exist_ok=True)
        if status != "unchanged":
            temporary = target.with_name(".f2a-" + target.name)
            shutil.copyfile(staged, temporary)
            os.replace(temporary, target)
        if not convert_only and sys.platform == "win32":
            family = names["fullName"] or (names["family"] + " " + names["style"]).strip()
            value_name = family + (" (OpenType)" if extension == ".otf" else " (TrueType)")
            register_windows({
                "path": target,
                "filename": target.name,
                "valueName": value_name,
            })
        return {
            "family": names["family"] or job.get("family"),
            "style": names["style"] or job.get("style"),
            "fullName": names["fullName"],
            "postScriptName": names["postScriptName"],
            "file": str(target),
            "status": status,
            "merged": merged,
        }
    finally:
        if font is not None:
            font.close()
        shutil.rmtree(work_dir, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--convert-only", action="store_true")
    args = parser.parse_args()

    manifest = read_manifest(args.manifest)
    target_dir = install_dir(args.convert_only)
    target_dir.mkdir(parents=True, exist_ok=True)
    results = []
    for job in manifest.get("jobs", []):
        try:
            results.append(install_job(job, target_dir, args.convert_only))
        except Exception as error:
            results.append({
                "family": job.get("family") or "",
                "style": job.get("style") or "",
                "status": "error",
                "error": str(error),
            })
    if not args.convert_only:
        refresh_font_cache(target_dir)
    print(json.dumps({
        "platform": sys.platform,
        "installDir": str(target_dir),
        "results": results,
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
