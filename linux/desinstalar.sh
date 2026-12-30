#!/bin/bash
# Desinstalador de Monitores XR18. Quita el servicio, las reglas del cortafuegos, el acceso y la app.
# La configuración y las escenas (/var/lib/xr18web) solo se borran si se pide.
set -uo pipefail
DIR=/opt/xr18web; DATOS=/var/lib/xr18web; USUARIO=xr18web; UNIDADES=/etc/systemd/system; REGLAS=$DIR/cortafuegos.txt
case "${XR_IDIOMA:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}" in es*) ES=1 ;; *) ES= ;; esac
t() { if [ -n "$ES" ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$(t "$1" "$2")"; }
sino() { local r=; printf '  %s ' "$(t "$1 [s/N]" "$2 [y/N]")"; IFS= read -r r; case "$r" in [sSyY]*) return 0 ;; *) return 1 ;; esac; }

[ "$(id -u)" -eq 0 ] || exec sudo XR_IDIOMA="${ES:+es}${ES:-en}" bash "${BASH_SOURCE[0]}" "$@"
echo
sino '¿Quitar Monitores XR18 de este equipo?' 'Remove XR18 Monitors from this computer?' || { t '  Cancelado: no se ha cambiado nada.' '  Cancelled: nothing has changed.'; echo; exit 0; }
cd /

systemctl disable --now xr18web-despierto.service xr18web.service >/dev/null 2>&1
rm -f "$UNIDADES/xr18web.service" "$UNIDADES/xr18web-despierto.service"
systemctl daemon-reload
ok 'Servicio quitado' 'Service removed'

if [ -f "$REGLAS" ]; then
  while IFS= read -r l; do
    case "$l" in
      ufw\ *) read -ra r <<< "${l#ufw }"; ufw delete allow "${r[@]}" >/dev/null 2>&1 ;;
      firewalld\ *) firewall-cmd --permanent --remove-rich-rule="${l#firewalld }" >/dev/null 2>&1 ;;
    esac
  done < "$REGLAS"
  if grep -q '^firewalld ' "$REGLAS"; then firewall-cmd --reload >/dev/null 2>&1; fi
  ok 'Reglas del cortafuegos quitadas' 'Firewall rules removed'
fi
rm -f /usr/share/applications/monitores-xr18.desktop
rm -rf "$DIR"
ok 'App borrada' 'App removed'

if [ -d "$DATOS" ] && sino "¿Borrar también la configuración, las escenas y el registro ($DATOS)?" "Also delete the settings, scenes and log ($DATOS)?"; then
  rm -rf "$DATOS"; userdel "$USUARIO" 2>/dev/null
  ok 'Datos borrados' 'Data deleted'
elif [ -d "$DATOS" ]; then echo "  $(t "Se conservan en $DATOS (una reinstalación los usará)." "Kept in $DATOS (reinstalling will use them).")"; fi
echo; printf '  \033[32m%s\033[0m\n' "$(t 'Desinstalación terminada.' 'Uninstalled.')"
