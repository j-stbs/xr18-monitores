# Prueba el paquete de Windows de principio a fin contra el simulador. INSTALA y DESINSTALA la app en este equipo: está
# pensado para las máquinas de usar y tirar de GitHub Actions (.github/workflows/pruebas.yml), no para un PC con la app en uso.
#   pwsh herramientas/probar-windows.ps1 dist/XR18Web-Windows.zip
param([Parameter(Mandatory)][string]$Zip)
if ($env:CI -ne 'true') { Write-Host 'Solo para máquinas de prueba (CI=true).'; exit 1 }
$ErrorActionPreference = 'Stop'
$script:Mal = 0
$Raiz = Split-Path -Parent $PSScriptRoot
$App = "$env:ProgramFiles\XR18Web"; $Datos = "$env:ProgramData\XR18Web"; $Cfg = "$Datos\config.json"
function Prueba($n, [scriptblock]$b) { try { $ok = & $b } catch { $ok = $false; $e = $_ }; if ($ok) { Write-Host "✅ $n" } else { Write-Host "❌ $n $e"; $script:Mal++ } }
function Hasta($s, [scriptblock]$b) { for ($i = 0; $i -lt $s; $i++) { try { if (& $b) { return $true } } catch { }; Start-Sleep 1 }; return $false }
function Estado { foreach ($p in 80, 8099) { try { return Invoke-RestMethod "http://127.0.0.1:$p/api/servidor" -TimeoutSec 2 } catch { } } }
function Login($pin) { (Invoke-WebRequest "http://127.0.0.1:$((Estado).puerto)/api/login" -Method Post -Body '{}' -ContentType 'application/json' -Headers @{ 'X-Pin' = "$pin" } -SkipHttpErrorCheck).StatusCode }
function Servidor { @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*XR18Web*server.js*' }) }
function Lanzar($ps1) { powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ps1 -Desatendido | Out-Host }

$T = Join-Path $env:RUNNER_TEMP 'xr18'; Expand-Archive $Zip $T -Force
$D = (Get-ChildItem $T -Directory | Select-Object -First 1).FullName
Prueba 'el paquete no lleva configuración ajena' { -not (Get-ChildItem $D -Recurse -Include config.json, datos.json) }
$sim = Start-Process node -ArgumentList "`"$Raiz\simulador.js`"" -PassThru -NoNewWindow -RedirectStandardOutput "$T\sim.log"

Write-Host '— Instalación sin preguntas'
Lanzar "$D\instalador\instalar.ps1"
Prueba 'responde' { Hasta 30 { Estado } }
Prueba 'es la versión del paquete' { (Estado).version -eq (Get-Content "$Raiz\package.json" -Raw | ConvertFrom-Json).version }
Prueba 'tarea programada en marcha, como SYSTEM' { $t = Get-ScheduledTask 'Monitores XR18'; $t.State -eq 'Running' -and $t.Principal.UserId -eq 'SYSTEM' }
Prueba 'regla del cortafuegos solo para la red local' { $r = Get-NetFirewallRule -Group 'Monitores XR18'; ($r | Get-NetFirewallAddressFilter).RemoteAddress -eq 'LocalSubnet' }
Prueba 'config.json solo lo leen SYSTEM y administradores' { -not ((Get-Acl $Cfg).Access | Where-Object { $_.IdentityReference -notmatch 'SYSTEM|Administrators|S-1-5-18|S-1-5-32-544' }) }
Prueba 'accesos en el escritorio y el menú Inicio' { (Test-Path "$env:PUBLIC\Desktop\Monitores XR18 - Servidor.lnk") -and (Test-Path "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Monitores XR18 - Servidor.lnk") }
$pin = (Get-Content $Cfg -Raw | ConvertFrom-Json).pinTecnico
Prueba 'el PIN es de 6 cifras; bueno 200 y malo 403' { $pin -match '^\d{6}$' -and (Login $pin) -eq 200 -and (Login '00000') -eq 403 }

Write-Host '— Reinstalar encima: conserva la configuración'
$c = Get-Content $Cfg -Raw | ConvertFrom-Json; $c | Add-Member ipMezcladora '127.0.0.1' -Force; [IO.File]::WriteAllText($Cfg, ($c | ConvertTo-Json -Depth 10))
Lanzar "$D\instalador\instalar.ps1"
Prueba 'conserva el PIN' { (Hasta 30 { Estado }) -and (Login $pin) -eq 200 }
Prueba 'conecta con la consola (simulador)' { Hasta 40 { (Estado).consola.conectada } }
Prueba 'la página del técnico se sirve' {
  $base = "http://127.0.0.1:$((Estado).puerto)"
  $pagina = (Invoke-WebRequest "$base/tecnico").Content
  # El script principal: tecnico.js hasta la 1.2.1, tecnico/principal.js después.
  if ($pagina -notmatch '<script[^>]*src="/?(tecnico(/principal)?\.js)') { return $false }
  (Invoke-WebRequest "$base/$($Matches[1])").StatusCode -eq 200
}

Write-Host '— Caídas'
$a = (Servidor)[0].ProcessId; Stop-Process -Id $a -Force
Prueba 'si se cae el servidor, vuelve' { Hasta 20 { $s = Servidor; $s.Count -eq 1 -and $s[0].ProcessId -ne $a -and (Estado) } }

Write-Host '— Desinstalar'
Lanzar "$App\desinstalar.ps1"
Prueba 'no queda la app, ni la tarea, ni la regla' { -not (Test-Path $App) -and -not (Get-ScheduledTask 'Monitores XR18' -ErrorAction SilentlyContinue) -and -not (Get-NetFirewallRule -Group 'Monitores XR18' -ErrorAction SilentlyContinue) }
Prueba 'no responde y no queda ningún servidor' { -not (Estado) -and (Servidor).Count -eq 0 }
Prueba 'conserva la configuración' { Test-Path $Cfg }
Stop-Process -Id $sim.Id -Force -ErrorAction SilentlyContinue
if ($script:Mal) { Get-Content "$Datos\registro\servidor.log" -Tail 30 -ErrorAction SilentlyContinue; Write-Host "$script:Mal pruebas fallaron"; exit 1 }
Write-Host 'Todo bien.'
