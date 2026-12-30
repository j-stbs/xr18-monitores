#!/bin/bash
# Instalador de Monitores XR18 para Linux con systemd (x86-64 y ARM de 64 bits).
#   bash instalar.sh                  pregunta el PIN y el nombre en la red
#   bash instalar.sh --desatendido    no pregunta nada: PIN al azar, que se muestra al final
# Se puede volver a ejecutar para actualizar la app o cambiar el PIN: conserva la configuración y las escenas.
#   - App:      /opt/xr18web        (app/ + bin/node)
#   - Datos:    /var/lib/xr18web    (config.json, datos.json, escenas/, registro/)
#   - Servicio: xr18web.service, con un usuario propio sin privilegios.
set -uo pipefail

DIR=/opt/xr18web; APP=$DIR/app; NODE=$DIR/bin/node; DATOS=/var/lib/xr18web; USUARIO=xr18web
UNIDADES=/etc/systemd/system; REGLAS=$DIR/cortafuegos.txt; LANZADOR=/usr/share/applications/monitores-xr18.desktop
ORIGEN=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
DESATENDIDO=; [ "${1:-}" = --desatendido ] && DESATENDIDO=1
case "${XR_IDIOMA:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}" in es*) ES=1 ;; *) ES= ;; esac

t() { if [ -n "$ES" ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
paso() { printf '\n\033[36m» %s\033[0m\n' "$(t "$1" "$2")"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$(t "$1" "$2")"; }
aviso() { printf '  \033[33m! %s\033[0m\n' "$(t "$1" "$2")"; }
fallo() { printf '\n  \033[31mERROR: %s\033[0m\n' "$(t "$1" "$2")" >&2; exit 1; }
RESP=
preguntar() { # texto_es texto_en por_defecto → RESP
  RESP=$3; [ -n "$DESATENDIDO" ] && return
  printf '  %s ' "$(t "$1" "$2")"
  IFS= read -r RESP || fallo 'No hay respuesta. Usa --desatendido para instalar sin preguntas.' 'No answer. Use --desatendido to install without questions.'
  RESP=${RESP//[[:space:]]/}; [ -n "$RESP" ] || RESP=$3
}
sino() { # texto_es texto_en por_defecto(s|n)
  local d; if [ "$3" = s ]; then d=$(t '[S/n]' '[Y/n]'); else d=$(t '[s/N]' '[y/N]'); fi
  preguntar "$1 $d" "$2 $d" "$3"
  case "$RESP" in [sSyY]*) return 0 ;; *) return 1 ;; esac
}

if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null || fallo 'Ejecútalo como root: su -c "bash instalar.sh"' 'Run it as root: su -c "bash instalar.sh"'
  t 'Pidiendo permisos de administrador…' 'Asking for administrator rights…'; echo
  exec sudo XR_IDIOMA="${ES:+es}${ES:-en}" bash "$ORIGEN/instalar.sh" "$@"
fi

echo; t '  Monitores XR18 - instalación para Linux' '  XR18 Monitors - Linux installer'; echo
echo '  ------------------------------------------'

[ -f "$ORIGEN/app/server.js" ] || fallo "No encuentro la app junto al instalador ($ORIGEN/app). Descomprime el paquete completo." "The app isn't next to the installer ($ORIGEN/app). Extract the whole package."
[ -d /run/systemd/system ] || fallo 'Este instalador necesita systemd. Sin él puedes usar Node.js y «npm start» (ver README).' 'This installer needs systemd. Without it, use Node.js and "npm start" (see the README).'
case "$(uname -m)" in
  x86_64 | amd64) ARQ=x64 ;;
  aarch64 | arm64) ARQ=arm64 ;;
  *) fallo "Procesador no compatible: $(uname -m). Hace falta un sistema de 64 bits (x86-64 o ARM)." "Unsupported processor: $(uname -m). A 64-bit system (x86-64 or ARM) is required." ;;
esac
PAQ=$ORIGEN/node/$ARQ/node
[ -f "$PAQ" ] || fallo "Falta $PAQ. Descomprime el paquete completo." "$PAQ is missing. Extract the whole package."
# Se prueba desde una copia: la carpeta de descargas puede estar en un disco que no deja ejecutar.
TMP=$(mktemp -d "${TMPDIR:-/var/tmp}/xr18web.XXXXXX") || exit 1
trap 'rm -rf "$TMP"' EXIT
install -m 755 "$PAQ" "$TMP/node"
VNODE=$("$TMP/node" -v 2>"$TMP/error") || {
  FALTA=$(sed -n 's/.*shared libraries: \([^:]*\):.*/\1/p' "$TMP/error")
  [ -z "$FALTA" ] || fallo "Falta la biblioteca $FALTA. Instálala con el gestor de paquetes (en Debian y Ubuntu: apt install libstdc++6) y repite." "The $FALTA library is missing. Install it with your package manager (on Debian and Ubuntu: apt install libstdc++6) and try again."
  fallo "Node.js no funciona en este sistema: $(head -n 1 "$TMP/error"). Hace falta un sistema de 64 bits con glibc 2.28 o posterior (Debian 10, Ubuntu 20.04, Fedora 29…)." \
    "Node.js can't run on this system: $(head -n 1 "$TMP/error"). A 64-bit system with glibc 2.28 or later is required (Debian 10, Ubuntu 20.04, Fedora 29…)."
}

version() { sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' "$1" 2>/dev/null | head -n 1; }
NUEVA=$(version "$ORIGEN/app/package.json"); INSTALADA=$(version "$APP/package.json")
if [ -n "$INSTALADA" ]; then
  echo "  $(t 'Versión instalada' 'Installed version'): $INSTALADA  ·  $(t 'este paquete' 'this package'): $NUEVA"
  if [ "$INSTALADA" != "$NUEVA" ] && [ "$(printf '%s\n%s\n' "$NUEVA" "$INSTALADA" | sort -V | head -n 1)" = "$NUEVA" ]; then
    sino 'Este paquete es más antiguo que lo instalado. ¿Instalarlo igualmente?' 'This package is older than what is installed. Install it anyway?' n || fallo 'Cancelado: se mantiene la versión instalada.' 'Cancelled: the installed version stays.'
  fi
fi

# ---- 1. Preguntas (antes de cambiar nada)
paso 'Configuración' 'Settings'
CFG=$DATOS/config.json; NUEVACFG=; [ -f "$CFG" ] || NUEVACFG=1
PIN=; NOMBRE=
if [ -n "$NUEVACFG" ]; then
  if [ -n "$DESATENDIDO" ]; then PIN=$("$TMP/node" -p 'require("crypto").randomInt(100000, 1000000)'); NOMBRE=mezcla
  else
    until [[ $PIN =~ ^[0-9]{4,8}$ && $PIN != 1234 ]]; do preguntar 'PIN del técnico (de 4 a 8 cifras; mejor 6 o más):' "Engineer's PIN (4 to 8 digits; 6 or more is better):" ''; PIN=$RESP; done
    until [[ $NOMBRE =~ ^[a-z0-9-]{1,40}$ ]]; do preguntar 'Nombre en la red: se entrará con http://NOMBRE.local (Enter = mezcla):' 'Network name: people will open http://NAME.local (Enter = mezcla):' mezcla; NOMBRE=${RESP,,}; done
  fi
else
  while :; do
    preguntar 'PIN del técnico (Enter para mantener el actual):' "Engineer's PIN (Enter keeps the current one):" ''; PIN=$RESP
    [[ -z $PIN || ( $PIN =~ ^[0-9]{4,8}$ && $PIN != 1234 ) ]] && break
    aviso 'El PIN debe tener de 4 a 8 cifras y no ser 1234.' 'The PIN must have 4 to 8 digits and not be 1234.'
  done
fi
DESPIERTO=; sino '¿Evitar que el equipo entre en reposo mientras funciona? (recomendado)' 'Keep this computer awake while it runs? (recommended)' s && DESPIERTO=1

# ---- 2. Copiar la app
paso "Copiando la app en $DIR" "Copying the app to $DIR"
systemctl stop xr18web.service 2>/dev/null
if ! id "$USUARIO" >/dev/null 2>&1; then
  NOLOGIN=$(command -v nologin || echo /usr/sbin/nologin)
  useradd --system --user-group --home-dir "$DATOS" --no-create-home --shell "$NOLOGIN" "$USUARIO" || fallo 'No se pudo crear el usuario del servicio.' "The service user couldn't be created."
fi
{ mkdir -p "$DIR/bin" && rm -rf "$APP" && install -m 755 "$TMP/node" "$NODE" && cp -R "$ORIGEN/app" "$APP" \
  && install -m 755 "$ORIGEN/desinstalar.sh" "$DIR/desinstalar.sh" && install -m 644 "$ORIGEN/LICENCIA.txt" "$ORIGEN/AVISOS.txt" "$ORIGEN/node/LICENCIA-Node.txt" "$DIR/" \
  && chown -R root:root "$DIR" && chmod 755 "$DIR" "$DIR/bin" && chmod -R u=rwX,go=rX "$APP" && chown -R "$USUARIO:$USUARIO" "$APP"; } \
  || fallo "No se pudo copiar la app en $DIR." "The app couldn't be copied to $DIR."
# La copia de seguridad de una actualización anterior ya no vale para esta instalación.
rm -rf "$DATOS/version-anterior"
command -v restorecon >/dev/null && restorecon -R "$DIR" 2>/dev/null
ok "Versión $NUEVA copiada (Node.js $VNODE)" "Version $NUEVA copied (Node.js $VNODE)"

# ---- 3. Configuración (se conserva si ya existía). El PIN va por el entorno: así no sale en la lista de procesos.
mkdir -p "$DATOS/escenas" "$DATOS/registro"
XR_PIN=$PIN XR_NOMBRE=$NOMBRE "$NODE" - "$CFG" "$APP/config.ejemplo.json" <<'JS' || fallo "No se pudo guardar $CFG (¿tiene un error de escritura?)." "$CFG couldn't be saved (does it have a typo?)."
const fs = require('fs'), [, , cfg, ejemplo] = process.argv, nueva = !fs.existsSync(cfg);
const c = JSON.parse(fs.readFileSync(nueva ? ejemplo : cfg, 'utf8').replace(/^\uFEFF/, ''));
if (nueva) c.puertoWeb = 80; // sin ":8080" en la dirección
if (process.env.XR_PIN) c.pinTecnico = process.env.XR_PIN;
if (process.env.XR_NOMBRE) c.nombreRed = process.env.XR_NOMBRE;
fs.writeFileSync(cfg, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 });
JS
chown -R "$USUARIO:$USUARIO" "$DATOS" && chmod 750 "$DATOS" && chmod 600 "$CFG"
ok "Configuración guardada en $DATOS" "Settings saved in $DATOS"

# ---- 4. Servicio: arranca con el equipo, antes de iniciar sesión
paso 'Arranque automático' 'Automatic start'
cat > "$UNIDADES/xr18web.service" <<UNIDAD
[Unit]
Description=Monitores XR18 (mezclas de in-ears desde el navegador)
Documentation=https://j-stbs.github.io/xr18-monitores-manual/manual.html
After=network.target
StartLimitIntervalSec=0

[Service]
User=$USUARIO
Group=$USUARIO
WorkingDirectory=$DATOS
ExecStart=$NODE $APP/servicio.js --datos $DATOS
Restart=always
RestartSec=3
TimeoutStopSec=10
UMask=0027
# Solo puede abrir puertos bajos (80) y escribir en sus dos carpetas.
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=$APP $DATOS
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
RestrictSUIDSGID=yes
LockPersonality=yes

[Install]
WantedBy=multi-user.target
UNIDAD
systemctl disable --now xr18web-despierto.service >/dev/null 2>&1; rm -f "$UNIDADES/xr18web-despierto.service"
INHIBIR=$(command -v systemd-inhibit)
if [ -n "$DESPIERTO" ] && [ -n "$INHIBIR" ]; then
  cat > "$UNIDADES/xr18web-despierto.service" <<UNIDAD
[Unit]
Description=Evita el reposo del equipo mientras Monitores XR18 funciona
PartOf=xr18web.service
After=xr18web.service

[Service]
ExecStart=$INHIBIR --what=sleep:idle --mode=block --who="Monitores XR18" --why="Los musicos controlan sus mezclas desde este equipo" $(command -v sleep) infinity
Restart=always
RestartSec=5

[Install]
WantedBy=xr18web.service
UNIDAD
fi
systemctl daemon-reload
[ -f "$UNIDADES/xr18web-despierto.service" ] && systemctl enable xr18web-despierto.service >/dev/null 2>&1
systemctl enable xr18web.service >/dev/null 2>&1 && systemctl restart xr18web.service || fallo 'El servicio no arranca. Mira: journalctl -u xr18web' "The service doesn't start. See: journalctl -u xr18web"
ok 'Servicio «xr18web» registrado e iniciado' 'Service "xr18web" registered and started'
if [ -f "$UNIDADES/xr18web-despierto.service" ]; then ok 'Sin reposo mientras funciona (no cierres la tapa)' "No sleep while it runs (don't close the lid)"
else aviso 'Si el equipo entra en reposo, las pantallas de los músicos dejarán de responder (la consola sigue sonando).' "If this computer sleeps, the musicians' screens stop responding (the console keeps playing)."; fi

# ---- 5. Comprobar que responde
paso 'Comprobando el servidor' 'Checking the server'
"$NODE" - "$CFG" > "$TMP/estado" 2>/dev/null <<'JS'
const c = JSON.parse(require('fs').readFileSync(process.argv[2], 'utf8')), puertos = [...new Set([c.puertoWeb || 8080, 8099])];
(async () => {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    for (const p of puertos) try {
      const e = await (await fetch(`http://127.0.0.1:${p}/api/servidor`, { signal: AbortSignal.timeout(2000) })).json();
      if (!e.direcciones) continue;
      if (!e.direcciones.nombre && i < 5) break; // el nombre en la red tarda un momento
      console.log([e.puerto, c.puertoWeb || 8080, ...[e.direcciones.nombre, ...e.direcciones.ips.map((x) => x.url)].filter(Boolean)].join('\n'));
      return;
    } catch { /* aún no */ }
  }
  process.exit(1);
})();
JS
mapfile -t ESTADO < "$TMP/estado"
PUERTO=${ESTADO[0]:-}
if [ -n "$PUERTO" ]; then
  ok "Servidor en marcha (puerto $PUERTO)" "Server running (port $PUERTO)"
  [ "$PUERTO" = "${ESTADO[1]}" ] || aviso "El puerto ${ESTADO[1]} lo usa otro programa: se usa el $PUERTO." "Port ${ESTADO[1]} is in use by another program: using $PUERTO."
else aviso "El servidor no responde todavía. Mira $DATOS/registro/servidor.log" "The server isn't responding yet. See $DATOS/registro/servidor.log"; fi

# ---- 6. Cortafuegos: solo si hay uno activo, y solo desde redes privadas
paso 'Cortafuegos' 'Firewall'
quitar_reglas() {
  [ -f "$REGLAS" ] || return 0
  while IFS= read -r l; do
    case "$l" in
      ufw\ *) read -ra r <<< "${l#ufw }"; ufw delete allow "${r[@]}" >/dev/null 2>&1 ;;
      firewalld\ *) firewall-cmd --permanent --remove-rich-rule="${l#firewalld }" >/dev/null 2>&1 ;;
    esac
  done < "$REGLAS"; rm -f "$REGLAS"
}
quitar_reglas
REDES='192.168.0.0/16 10.0.0.0/8 172.16.0.0/12 169.254.0.0/16'; P=${PUERTO:-80}; MAL=
if command -v ufw >/dev/null && LC_ALL=C ufw status 2>/dev/null | grep -q '^Status: active'; then
  for red in $REDES; do for r in "proto tcp from $red to any port $P" "proto udp from $red to any port 5353" "proto udp from $red port 10024 to any"; do
    read -ra a <<< "$r"; if ufw allow "${a[@]}" >/dev/null; then echo "ufw $r" >> "$REGLAS"; else MAL=1; fi
  done; done; FW=ufw
elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
  for red in $REDES; do for r in "port port=\"$P\" protocol=\"tcp\"" 'port port="5353" protocol="udp"' 'source-port port="10024" protocol="udp"'; do
    r="rule family=\"ipv4\" source address=\"$red\" $r accept"
    if firewall-cmd --permanent --add-rich-rule="$r" >/dev/null; then echo "firewalld $r" >> "$REGLAS"; else MAL=1; fi
  done; done; firewall-cmd --reload >/dev/null || MAL=1; FW=firewalld
else FW=; fi
if [ -n "$MAL" ]; then aviso "Alguna regla de $FW no se pudo añadir. Permite desde la red local: TCP $P, UDP 5353 y UDP desde el puerto 10024." "Some $FW rules couldn't be added. Allow from the local network: TCP $P, UDP 5353 and UDP from port 10024."
elif [ -n "$FW" ]; then ok "Permitido en $FW, solo desde la red local (web, nombre .local y consola)" "Allowed in $FW, local network only (web, .local name and console)"
else ok "No hay ufw ni firewalld activos. Si usas otro cortafuegos, permite TCP $P, UDP 5353 y UDP desde el puerto 10024." "Neither ufw nor firewalld is active. With another firewall, allow TCP $P, UDP 5353 and UDP from port 10024."; fi

# ---- 7. Acceso en el menú de aplicaciones
SUFIJO=; [ "$P" = 80 ] || SUFIJO=":$P"
if [ -d /usr/share/applications ]; then
  cat > "$LANZADOR" <<LAN
[Desktop Entry]
Type=Application
Name=Monitores XR18 - Servidor
Name[en]=XR18 Monitors - Server
Comment=Direcciones, QR, consola, dispositivos y actualizaciones
Comment[en]=Addresses, QR code, console, devices and updates
Exec=xdg-open http://localhost$SUFIJO/servidor
Icon=multimedia-volume-control
Categories=AudioVideo;Audio;
LAN
  chmod 644 "$LANZADOR"
fi

echo
if [ -n "$PUERTO" ]; then
  t '  Músicos (en la misma Wi-Fi que este equipo):' '  Musicians (on the same Wi-Fi as this computer):'; echo
  for u in "${ESTADO[@]:2}"; do echo "     $u/"; done
  t '  Técnico: lo mismo + /tecnico' '  Engineer: the same + /tecnico'; echo
fi
[ -n "$PIN" ] && echo "  $(t 'PIN del técnico' "Engineer's PIN"): $PIN"
echo "  $(t 'Vista del servidor, con el QR' 'Server view, with the QR code'): http://localhost$SUFIJO/servidor"
echo; printf '  \033[32m%s\033[0m\n' "$(t 'Instalación terminada. El servidor arrancará solo cada vez que se encienda el equipo.' 'Done. The server starts by itself every time this computer turns on.')"
echo "  $(t 'Para desinstalar' 'To uninstall'): sudo bash $DIR/desinstalar.sh"
