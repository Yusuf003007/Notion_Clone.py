# PyInstaller tanimi. Windows'ta tek dosyalik Potion.exe, macOS'ta Potion.app uretir.
# Proje kokunden calistirilir: python -m PyInstaller --noconfirm --clean paketleme/potion.spec
import os
import re
import sys

KOK = os.path.dirname(SPECPATH)
APP = os.path.join(KOK, "app")

with open(os.path.join(APP, "__init__.py"), encoding="utf-8") as f:
    SURUM = re.search(r'__version__ = "([^"]+)"', f.read()).group(1)

moduller = sorted(f"app.{ad[:-3]}" for ad in os.listdir(APP) if ad.endswith(".py") and ad != "__init__.py")

a = Analysis(
    [os.path.join(KOK, "baslat.py")],
    pathex=[KOK],
    datas=[(os.path.join(APP, "web"), os.path.join("app", "web"))],
    hiddenimports=moduller + ["waitress", "psutil"],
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
        version=SURUM,
        info_plist={
            "CFBundleName": "Potion",
            "CFBundleDisplayName": "Potion",
            "CFBundleShortVersionString": SURUM,
            "CFBundleVersion": SURUM,
            "NSHighResolutionCapable": True,
            "LSMinimumSystemVersion": "11.0",
            "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
        },
    )
else:
    surum_dosyasi = None
    if sys.platform == "win32":
        from PyInstaller.utils.win32.versioninfo import (
            FixedFileInfo, StringFileInfo, StringStruct, StringTable, VarFileInfo, VarStruct, VSVersionInfo)
        dortlu = tuple(int(x) for x in (SURUM.split(".") + ["0", "0", "0"])[:4])
        bilgi = VSVersionInfo(
            ffi=FixedFileInfo(filevers=dortlu, prodvers=dortlu),
            kids=[
                StringFileInfo([StringTable("041F04B0", [
                    StringStruct("ProductName", "Potion"),
                    StringStruct("FileDescription", "Potion"),
                    StringStruct("FileVersion", SURUM),
                    StringStruct("ProductVersion", SURUM),
                    StringStruct("InternalName", "Potion"),
                    StringStruct("OriginalFilename", "Potion.exe"),
                ])]),
                VarFileInfo([VarStruct("Translation", [0x041F, 1200])]),
            ],
        )
        os.makedirs(workpath, exist_ok=True)
        surum_dosyasi = os.path.join(workpath, "surum_bilgisi.txt")
        with open(surum_dosyasi, "w", encoding="utf-8") as f:
            f.write(str(bilgi))
    exe = EXE(
        pyz, a.scripts, a.binaries, a.datas, [],
        name="Potion",
        console=False,
        upx=False,
        icon=os.path.join(APP, "web", "ikon.ico") if sys.platform == "win32" else None,
        version=surum_dosyasi,
    )
