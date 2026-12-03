@echo off
setlocal
set "SRC=%~dp0"
set "SDK=%SRC%..\sdk\AfterEffectsSDK_27.0_win\Examples"
set "OBJ=%SRC%..\build\PhotoshopLayer"
if not defined EXTENDSCRIPT_INCLUDE set "EXTENDSCRIPT_INCLUDE=%SRC%..\..\CEP SDK\ExtendScript-Toolkit\Samples\cpp\source\include"
if not exist "%EXTENDSCRIPT_INCLUDE%\SoSharedLibDefs.h" (
  echo Set EXTENDSCRIPT_INCLUDE to the ExtendScript SDK directory containing SoSharedLibDefs.h.
  exit /b 1
)
for /f "usebackq delims=" %%v in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VC=%%v"
if not defined VC exit /b 1
call "%VC%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
if not exist "%OBJ%" mkdir "%OBJ%" || exit /b 1
pushd "%OBJ%" || exit /b 1
cl /nologo /EP /I"%SDK%\Headers" "%SRC%PhotoshopLayer.r" > plugin.rr || exit /b 1
"%SDK%\Resources\PiPLtool.exe" plugin.rr plugin.rrc || exit /b 1
cl /nologo /D MSWindows /EP plugin.rrc > plugin.rc || exit /b 1
rc /nologo /fo plugin.res plugin.rc || exit /b 1
cl /nologo /O2 /MT /EHsc /std:c++17 /W3 /LD /D MSWindows /D _WINDOWS /I"%SDK%\Headers" /I"%SDK%\Headers\SP" /I"%EXTENDSCRIPT_INCLUDE%" "%SRC%PhotoshopLayer.cpp" plugin.res /link /OUT:"%SRC%F2APhotoshopLayer.aex" /IMPLIB:plugin.lib
exit /b %errorlevel%
