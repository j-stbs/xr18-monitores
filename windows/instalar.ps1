# Instalador de Monitores XR18 para Windows 10/11.
# Lo lanza Instalar.cmd. Se puede volver a ejecutar para actualizar la app o cambiar el PIN: conserva la configuración y las escenas.
#   - App:   C:\Program Files\XR18Web   (app\ + node\node.exe)
#   - Datos: C:\ProgramData\XR18Web     (config.json, datos.json, escenas\, registro\)
#   - Servicio: tarea programada "Monitores XR18" que arranca con Windows (antes de iniciar sesión) como SYSTEM.
param([switch]$Desatendido)
$ErrorActionPreference = 'Stop'

function Es-Admin {
  ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}
if (-not (Es-Admin)) {
  Write-Host 'Pidiendo permisos de administrador...'
  $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  if ($Desatendido) { $a += '-Desatendido' }
  try { Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $a } catch { Write-Host 'Instalación cancelada: hacen falta permisos de administrador.' -ForegroundColor Yellow; Start-Sleep 4 }
  exit
}

$Host.UI.RawUI.WindowTitle = 'Monitores XR18 - Instalador'
$Origen = Split-Path -Parent $PSScriptRoot
$Dir = Join-Path $env:ProgramFiles 'XR18Web'
$AppDir = Join-Path $Dir 'app'
$Datos = Join-Path $env:ProgramData 'XR18Web'
$Tarea = 'Monitores XR18'
$Grupo = 'Monitores XR18'
$ClaveDesinstalar = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\XR18Web'
$Menu = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'
$Inicio = Join-Path $Menu 'StartUp'
$Escritorio = Join-Path $env:PUBLIC 'Desktop'
$NombreAcceso = 'Monitores XR18 - Servidor.lnk'

function Paso($t) { Write-Host ''; Write-Host "» $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "  ✓ $t" -ForegroundColor Green }
function Aviso($t) { Write-Host "  ! $t" -ForegroundColor Yellow }
function Preguntar($texto, $porDefecto) {
  if ($Desatendido) { return $porDefecto }
  $r = Read-Host "  $texto"
  if ([string]::IsNullOrWhiteSpace($r)) { return $porDefecto }
  return $r.Trim()
}
function SiNo($texto, $porDefecto) {
  $d = if ($porDefecto) { 'S/n' } else { 's/N' }
  $r = Preguntar "$texto [$d]" ''
  if ($r -eq '') { return $porDefecto }
  return ($r -match '^(s|si|sí|y|yes)$')
}
function Poner($obj, $clave, $valor) { $obj | Add-Member -NotePropertyName $clave -NotePropertyValue $valor -Force }
function VersionDe($pkg) {
  try { return [version]((Get-Content $pkg -Raw -Encoding UTF8 | ConvertFrom-Json).version) } catch { return $null }
}

try {
  Write-Host ''
  Write-Host '  Monitores XR18 - instalación para Windows' -ForegroundColor White
  Write-Host '  ------------------------------------------'

  if (-not (Test-Path (Join-Path $Origen 'app\server.js'))) {
    throw "No encuentro la app junto al instalador ($Origen\app). Descomprime el ZIP completo y ejecuta Instalar.cmd desde esa carpeta."
  }
  # Archivos descargados de internet: quitar la marca para que Windows no los bloquee.
  Get-ChildItem -Path $Origen -Recurse -File | Unblock-File -ErrorAction SilentlyContinue

  $vNueva = VersionDe (Join-Path $Origen 'app\package.json')
  $vInstalada = VersionDe (Join-Path $AppDir 'package.json')
  if ($vInstalada) {
    Write-Host "  Versión instalada: $vInstalada  ·  este paquete: $vNueva"
    if ($vNueva -lt $vInstalada -and -not (SiNo "Este paquete es más antiguo que lo instalado. ¿Instalarlo igualmente?" $false)) {
      throw 'Instalación cancelada: se mantiene la versión instalada.'
    }
  }

  # ---- 1. Detener la versión anterior
  Paso 'Preparando'
  if (Get-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $Tarea -ErrorAction SilentlyContinue
    Ok 'Servicio anterior detenido'
  }
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($Dir, [StringComparison]::OrdinalIgnoreCase) -ge 0 } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 800

  # ---- 2. Node.js (el del paquete; si no viene, el instalado o winget)
  Paso 'Node.js'
  $NodePaquete = Join-Path $Origen 'node\node.exe'
  if (Test-Path $NodePaquete) {
    $Node = Join-Path $Dir 'node\node.exe'
    New-Item -ItemType Directory -Force -Path (Split-Path $Node) | Out-Null
    Copy-Item $NodePaquete $Node -Force
  } else {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $cmd -and (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
      Aviso 'Node.js no está instalado: instalándolo con winget (necesita internet)...'
      winget install --id OpenJS.NodeJS.LTS -e --silent --scope machine --accept-package-agreements --accept-source-agreements | Out-Host
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
      $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    }
    if (-not $cmd) { throw 'No hay Node.js. Usa el paquete que incluye node\node.exe, o instala Node.js LTS desde https://nodejs.org y vuelve a ejecutar el instalador.' }
    $Node = $cmd.Source
  }
  $vNode = (& $Node -v).Trim()
  if ([int]($vNode -replace '^v(\d+).*', '$1') -lt 18) { throw "Node.js $vNode es demasiado antiguo: hace falta la versión 18 o posterior." }
  Ok "Node.js $vNode ($Node)"

  # ---- 3. Copiar la app
  Paso "Copiando la app en $Dir"
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  if (Test-Path $AppDir) { Remove-Item $AppDir -Recurse -Force }
  Copy-Item (Join-Path $Origen 'app') $AppDir -Recurse -Force
  Copy-Item (Join-Path $PSScriptRoot 'desinstalar.ps1') $Dir -Force
  Copy-Item (Join-Path $Origen 'Desinstalar.cmd') $Dir -Force
  # La copia de seguridad de una actualización anterior ya no vale para esta instalación.
  Remove-Item (Join-Path $Datos 'version-anterior') -Recurse -Force -ErrorAction SilentlyContinue
  Ok "Versión $vNueva copiada"

  # ---- 4. Configuración (se conserva si ya existía)
  Paso "Configuración ($Datos)"
  New-Item -ItemType Directory -Force -Path $Datos, (Join-Path $Datos 'escenas'), (Join-Path $Datos 'registro') | Out-Null
  $CfgPath = Join-Path $Datos 'config.json'
  $nueva = -not (Test-Path $CfgPath)
  $base = if ($nueva) { Join-Path $AppDir 'config.ejemplo.json' } else { $CfgPath }
  $cfg = (Get-Content $base -Raw -Encoding UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json

  if ($nueva) { Poner $cfg 'puertoWeb' 80 }  # sin ":8080" en la dirección
  $pin = [string]$cfg.pinTecnico
  if ($nueva -or $pin -eq '1234' -or [string]::IsNullOrWhiteSpace($pin)) {
    if ($Desatendido) { $pin = [string](Get-Random -Minimum 1000 -Maximum 9999) }
    else {
      do { $pin = Preguntar 'PIN del técnico (4 a 8 cifras)' '' } until ($pin -match '^\d{4,8}$' -and $pin -ne '1234')
    }
  } else {
    $r = Preguntar "PIN del técnico (Enter para mantener el actual)" ''
    while ($r -ne '' -and $r -notmatch '^\d{4,8}$') { $r = Preguntar 'El PIN debe tener de 4 a 8 cifras. PIN (Enter para mantener)' '' }
    if ($r -ne '') { $pin = $r }
  }
  Poner $cfg 'pinTecnico' $pin

  $nombreRed = if ($null -ne $cfg.nombreRed) { [string]$cfg.nombreRed } else { 'mezcla' }
  if ($nueva) {
    do { $nombreRed = (Preguntar "Nombre en la red: se entrará con http://NOMBRE.local (Enter = $nombreRed)" $nombreRed).ToLower() } until ($nombreRed -match '^[a-z0-9-]{1,40}$')
  }
  Poner $cfg 'nombreRed' $nombreRed

  $pkgRepo = (Get-Content (Join-Path $AppDir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).repository
  if (-not $cfg.github -and -not $pkgRepo) {
    $repo = Preguntar 'Repositorio de GitHub para avisar de versiones nuevas (usuario/repo, Enter para omitir)' ''
    if ($repo -match '^[\w.-]+/[\w.-]+$') { Poner $cfg 'github' $repo }
  }
  # El repositorio es privado: para ver las versiones nuevas hace falta un token de GitHub de solo lectura.
  if ($cfg.github -or $pkgRepo) {
    $hayToken = -not [string]::IsNullOrWhiteSpace([string]$cfg.githubToken)
    $msg = if ($hayToken) { 'Token de GitHub para las actualizaciones (Enter para mantener el actual, "-" para quitarlo)' } else { 'Token de GitHub para las actualizaciones (solo lectura; Enter para omitir)' }
    $tok = Preguntar $msg ''
    if ($tok -eq '-') { $cfg.PSObject.Properties.Remove('githubToken') }
    elseif ($tok -match '^(github_pat_|ghp_)[A-Za-z0-9_]+$') { Poner $cfg 'githubToken' $tok }
    elseif ($tok -ne '') { Aviso 'Eso no parece un token de GitHub (empieza por github_pat_): no se ha guardado.' }
    if (-not $cfg.githubToken) { Aviso 'Sin token no se verán las versiones nuevas (el repositorio es privado). Se puede añadir volviendo a ejecutar el instalador.' }
  }

  $json = $cfg | ConvertTo-Json -Depth 10
  [IO.File]::WriteAllText($CfgPath, $json, (New-Object Text.UTF8Encoding $false))
  # Solo SYSTEM y administradores pueden leer la configuración (contiene el PIN).
  icacls $Datos /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  Ok 'Configuración guardada'

  # ---- 5. Cortafuegos: solo la red local
  Paso 'Cortafuegos de Windows'
  Get-NetFirewallRule -Group $Grupo -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName "$Grupo (red local)" -Group $Grupo -Direction Inbound -Program $Node -Action Allow `
    -Profile Any -RemoteAddress LocalSubnet -Description 'Páginas web de los músicos y del técnico, mDNS (NOMBRE.local) y respuestas de la consola.' | Out-Null
  Ok 'Permitido desde la red local (web, mDNS y consola)'

  # ---- 6. Servicio: arranca con Windows, antes de iniciar sesión
  Paso 'Arranque automático'
  $accion = New-ScheduledTaskAction -Execute $Node -Argument "`"$AppDir\servicio.js`" --datos `"$Datos`"" -WorkingDirectory $Datos
  $disparador = New-ScheduledTaskTrigger -AtStartup
  $cuenta = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  $ajustes.Priority = 4  # prioridad normal (las tareas van por defecto en baja)
  Register-ScheduledTask -TaskName $Tarea -Action $accion -Trigger $disparador -Principal $cuenta -Settings $ajustes `
    -Description 'Servidor web de Monitores XR18 (mezclas de in-ears). Se reinicia solo si se cae.' -Force | Out-Null
  Start-ScheduledTask -TaskName $Tarea
  Ok "Tarea «$Tarea» registrada e iniciada"

  # ---- 7. Energía
  Paso 'Energía'
  if (SiNo '¿Evitar que el equipo entre en reposo mientras esté enchufado? (recomendado)' $true) {
    powercfg /change standby-timeout-ac 0 | Out-Null
    powercfg /change hibernate-timeout-ac 0 | Out-Null
    Ok 'Sin reposo con el cargador conectado (la pantalla sí puede apagarse)'
  } else { Aviso 'Si el equipo entra en reposo, las pantallas de los músicos dejarán de responder (la consola sigue sonando).' }

  # ---- 8. Accesos a la vista del servidor
  Paso 'Accesos directos'
  $sufijo = if ([int]$cfg.puertoWeb -eq 80) { '' } else { ":$($cfg.puertoWeb)" }
  $UrlSrv = "http://localhost$sufijo/servidor"
  $Edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
    Where-Object { Test-Path $_ } | Select-Object -First 1
  $shell = New-Object -ComObject WScript.Shell
  function Acceso($carpeta) {
    $l = $shell.CreateShortcut((Join-Path $carpeta $NombreAcceso))
    if ($Edge) { $l.TargetPath = $Edge; $l.Arguments = "--app=$UrlSrv"; $l.IconLocation = "$Edge,0" }
    else { $l.TargetPath = Join-Path $env:WINDIR 'explorer.exe'; $l.Arguments = $UrlSrv }
    $l.Description = 'Estado del servidor de Monitores XR18: direcciones, QR, consola, dispositivos y actualizaciones'
    $l.Save()
  }
  Acceso $Menu
  Acceso $Escritorio
  Ok 'Menú Inicio y escritorio: «Monitores XR18 - Servidor»'
  if (SiNo '¿Abrir la vista del servidor al iniciar sesión en este equipo?' $true) { Acceso $Inicio; Ok 'Se abrirá al iniciar sesión' }
  else { Remove-Item (Join-Path $Inicio $NombreAcceso) -ErrorAction SilentlyContinue }

  # ---- 9. "Aplicaciones instaladas" de Windows
  New-Item $ClaveDesinstalar -Force | Out-Null
  $tamKB = [int]((Get-ChildItem $Dir -Recurse -File | Measure-Object Length -Sum).Sum / 1KB)
  $props = @{
    DisplayName = 'Monitores XR18'; DisplayVersion = "$vNueva"; Publisher = 'Monitores XR18'; InstallLocation = $Dir; DisplayIcon = $Node
    UninstallString = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$Dir\desinstalar.ps1`""
  }
  foreach ($k in $props.Keys) { Set-ItemProperty $ClaveDesinstalar -Name $k -Value $props[$k] }
  foreach ($k in 'NoModify', 'NoRepair') { Set-ItemProperty $ClaveDesinstalar -Name $k -Value 1 -Type DWord }
  Set-ItemProperty $ClaveDesinstalar -Name EstimatedSize -Value $tamKB -Type DWord

  # ---- 10. Comprobar que responde
  Paso 'Comprobando el servidor'
  $estado = $null
  for ($i = 0; $i -lt 30 -and -not $estado; $i++) {
    Start-Sleep -Seconds 1
    foreach ($p in @([int]$cfg.puertoWeb, 8099)) {
      try { $estado = Invoke-RestMethod "http://127.0.0.1:$p/api/servidor" -TimeoutSec 2; break } catch { }
    }
  }
  Write-Host ''
  if ($estado) {
    Ok "Servidor en marcha (puerto $($estado.puerto))"
    if ($estado.puerto -ne [int]$cfg.puertoWeb) {
      Aviso "El puerto $($cfg.puertoWeb) lo usa otro programa: se usa el $($estado.puerto)."
      $UrlSrv = "http://localhost:$($estado.puerto)/servidor"
    }
    Write-Host ''
    Write-Host '  Músicos (desde la Wi-Fi de la consola):' -ForegroundColor White
    if ($estado.direcciones.nombre) { Write-Host "     $($estado.direcciones.nombre)/" -ForegroundColor Green }
    foreach ($ip in $estado.direcciones.ips) { Write-Host "     $($ip.url)/   ($($ip.iface))" }
    Write-Host '  Técnico: lo mismo + /tecnico' -ForegroundColor White
    Write-Host "  PIN del técnico: $pin" -ForegroundColor White
  } else {
    Aviso "El servidor no responde todavía. Mira el registro en $Datos\registro\servidor.log"
  }
  Write-Host ''
  Write-Host '  Instalación terminada. El servidor arrancará solo cada vez que se encienda el equipo.' -ForegroundColor Green
  # Abrirla a través del Explorador para que no se abra como administrador.
  if ($estado -and $estado.puerto -eq [int]$cfg.puertoWeb) { Start-Process explorer.exe "`"$(Join-Path $Menu $NombreAcceso)`"" }
  else { Start-Process explorer.exe $UrlSrv }
} catch {
  Write-Host ''
  Write-Host "  ERROR: $($_.Exception.Message)" -ForegroundColor Red
}
if (-not $Desatendido) { Write-Host ''; Read-Host '  Pulsa Enter para cerrar' | Out-Null }
