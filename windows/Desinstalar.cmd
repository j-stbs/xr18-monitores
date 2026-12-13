@echo off
rem Desinstalador de Monitores XR18. Funciona desde el paquete o desde C:\Program Files\XR18Web.
if exist "%~dp0desinstalar.ps1" (set "XR_PS1=%~dp0desinstalar.ps1") else (set "XR_PS1=%~dp0instalador\desinstalar.ps1")
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%XR_PS1%" & exit /b
