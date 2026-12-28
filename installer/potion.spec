# PyInstaller spec. Produces a single-file Potion.exe on Windows and Potion.app on macOS.
# Run from the project root: python -m PyInstaller --noconfirm --clean installer/potion.spec
import os
import re
import sys

ROOT = os.path.dirname(SPECPATH)
APP = os.path.join(ROOT, "app")

with open(os.path.join(APP, "__init__.py"), encoding="utf-8") as f:
    VERSION = re.search(r'__version__ = "([^"]+)"', f.read()).group(1)

modules = sorted(f"app.{name[:-3]}" for name in os.listdir(APP) if name.endswith(".py") and name != "__init__.py")

a = Analysis(
    [os.path.join(ROOT, "start.py")],
    pathex=[ROOT],
    datas=[(os.path.join(APP, "web"), os.path.join("app", "web"))],
    hiddenimports=modules + ["waitress", "psutil"],
)
pyz = PYZ(a.pure)

if sys.platform == "darwin":
    exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="Potion", console=False, upx=False)
    coll = COLLECT(exe, a.binaries, a.datas, name="Potion", upx=False)
    app = BUNDLE(
        coll,
        name="Potion.app",
        icon=os.path.join(SPECPATH, "potion.icns"),
        bundle_identifier="com.potion.desktop",
        version=VERSION,
        info_plist={
            "CFBundleName": "Potion",
            "CFBundleDisplayName": "Potion",
            "CFBundleShortVersionString": VERSION,
            "CFBundleVersion": VERSION,
            "NSHighResolutionCapable": True,
            "LSMinimumSystemVersion": "11.0",
            "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
        },
    )
else:
    version_file = None
    if sys.platform == "win32":
        from PyInstaller.utils.win32.versioninfo import (
            FixedFileInfo, StringFileInfo, StringStruct, StringTable, VarFileInfo, VarStruct, VSVersionInfo)
        four_part = tuple(int(x) for x in (VERSION.split(".") + ["0", "0", "0"])[:4])
        info = VSVersionInfo(
            ffi=FixedFileInfo(filevers=four_part, prodvers=four_part),
            kids=[
                StringFileInfo([StringTable("041F04B0", [
                    StringStruct("ProductName", "Potion"),
                    StringStruct("FileDescription", "Potion"),
                    StringStruct("FileVersion", VERSION),
                    StringStruct("ProductVersion", VERSION),
                    StringStruct("InternalName", "Potion"),
                    StringStruct("OriginalFilename", "Potion.exe"),
                ])]),
                VarFileInfo([VarStruct("Translation", [0x041F, 1200])]),
            ],
        )
        os.makedirs(workpath, exist_ok=True)
        version_file = os.path.join(workpath, "version_info.txt")
        with open(version_file, "w", encoding="utf-8") as f:
            f.write(str(info))
    exe = EXE(
        pyz, a.scripts, a.binaries, a.datas, [],
        name="Potion",
        console=False,
        upx=False,
        icon=os.path.join(APP, "web", "icon.ico") if sys.platform == "win32" else None,
        version=version_file,
    )
