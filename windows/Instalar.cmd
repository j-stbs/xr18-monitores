@echo off
rem Instalador de Monitores XR18 para Windows 10/11. Pide permisos de administrador.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalador\instalar.ps1" %* & exit /b
