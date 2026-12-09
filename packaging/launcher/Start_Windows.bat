@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title 树懒物语 SlothTale v0.30.1
echo 正在打开 树懒物语 SlothTale v0.30.1，请稍等……
if not exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" (
  echo 无法找到 Windows 自带的 PowerShell。请换到正常启用 PowerShell 的 Windows 电脑再启动。
  pause
  exit /b 1
)
if not exist "%~dp0local-server.ps1" (
  echo 启动文件不完整。请先解压整个压缩包，不要只把 Start_Windows.bat 拖出来。
  pause
  exit /b 1
)
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0local-server.ps1"
if errorlevel 1 (
  echo.
  echo 没有启动成功。请按上方中文提示处理，然后再次双击 Start_Windows.bat。
  echo 请不要直接双击 index.html；那里读不到原来的聊天。
  pause
)
