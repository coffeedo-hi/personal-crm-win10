@echo off
setlocal
set CSC=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe
if not exist "%CSC%" exit /b 1
"%CSC%" /nologo /target:winexe /optimize+ /codepage:65001 /utf8output /win32icon:"assets\app-icon.ico" /out:"個人客戶人資管理系統.exe" /r:System.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll "src\Win10AppLauncher.cs"
if errorlevel 1 exit /b 1
echo Build succeeded.
