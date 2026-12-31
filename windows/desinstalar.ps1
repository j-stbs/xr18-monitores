# Desinstalador de Monitores XR18. Quita el servicio, el cortafuegos, los accesos y la app.
# La configuración y las escenas (C:\ProgramData\XR18Web) solo se borran si se pide.
#   -Desatendido: sin preguntas; conserva la configuración y las escenas.
param([switch]$Desatendido)
$ErrorActionPreference = 'Stop'

if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  if ($Desatendido) { $a += '-Desatendido' }
  try { Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $a } catch { }
  exit
}

$Host.UI.RawUI.WindowTitle = 'Monitores XR18 - Desinstalar'
$Dir = Join-Path $env:ProgramFiles 'XR18Web'
$Datos = Join-Path $env:ProgramData 'XR18Web'
$Tarea = 'Monitores XR18'
$Grupo = 'Monitores XR18'
$Menu = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'
$NombreAcceso = 'Monitores XR18 - Servidor.lnk'

try {
  Write-Host ''
  Write-Host '  Monitores XR18 - desinstalar' -ForegroundColor White
  Write-Host ''
  $r = if ($Desatendido) { 's' } else { Read-Host '  ¿Quitar Monitores XR18 de este equipo? [s/N]' }
  if ($r -notmatch '^(s|si|sí|y|yes)$') { throw 'Cancelado: no se ha cambiado nada.' }
  Set-Location $env:TEMP

  if (Get-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $Tarea -Confirm:$false
  }
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($Dir, [StringComparison]::OrdinalIgnoreCase) -ge 0 } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Write-Host '  ✓ Servicio quitado' -ForegroundColor Green

  Get-NetFirewallRule -Group $Grupo -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Write-Host '  ✓ Reglas del cortafuegos quitadas' -ForegroundColor Green

  foreach ($c in @($Menu, (Join-Path $Menu 'StartUp'), (Join-Path $env:PUBLIC 'Desktop'))) { Remove-Item (Join-Path $c $NombreAcceso) -ErrorAction SilentlyContinue }
  Remove-Item 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\XR18Web' -Recurse -ErrorAction SilentlyContinue
  Write-Host '  ✓ Accesos directos quitados' -ForegroundColor Green

  Start-Sleep -Milliseconds 800
  Remove-Item $Dir -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path $Dir) { Write-Host "  ! No se pudo borrar todo $Dir (¿algún archivo abierto?). Bórralo a mano." -ForegroundColor Yellow }
  else { Write-Host '  ✓ App borrada' -ForegroundColor Green }

  if (Test-Path $Datos) {
    $r = if ($Desatendido) { 'n' } else { Read-Host "  ¿Borrar también la configuración, las escenas y el registro ($Datos)? [s/N]" }
    if ($r -match '^(s|si|sí|y|yes)$') { Remove-Item $Datos -Recurse -Force; Write-Host '  ✓ Datos borrados' -ForegroundColor Green }
    else { Write-Host "  Se conservan en $Datos (una reinstalación los usará)." }
  }
  Write-Host ''
  Write-Host '  Desinstalación terminada.' -ForegroundColor Green
} catch {
  Write-Host "  $($_.Exception.Message)" -ForegroundColor Yellow
}
if (-not $Desatendido) { Write-Host ''; Read-Host '  Pulsa Enter para cerrar' | Out-Null }
