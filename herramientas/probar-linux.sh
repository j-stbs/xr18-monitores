#!/bin/bash
# Prueba el paquete de Linux de principio a fin contra el simulador. INSTALA y DESINSTALA la app en este equipo: está pensado
# para las máquinas de usar y tirar de GitHub Actions (.github/workflows/linux.yml), no para un equipo con la app en uso.
#   sudo bash herramientas/probar-linux.sh dist/XR18Web-Linux.tar.gz
set -uo pipefail
[ "${CI:-}" = true ] || { echo 'Solo para máquinas de prueba (CI=true).'; exit 1; }
PAQ=$(realpath "$1"); RAIZ=$(cd "$(dirname "$0")/.." && pwd); T=$(mktemp -d); MAL=0
export XR_IDIOMA=es
prueba() { local n=$1; shift; if "$@" >"$T/salida" 2>&1; then echo "✅ $n"; else echo "❌ $n"; head -n 5 "$T/salida"; MAL=$((MAL + 1)); fi; }
hasta() { local n=$1; shift; for _ in $(seq "$n"); do "$@" && return 0; sleep 1; done; return 1; }
api() { curl -fsS -m 3 "http://127.0.0.1:${P:-80}/api/servidor"; }
campo() { api 2>/dev/null | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const e=JSON.parse(s);console.log(eval("e."+process.argv[1]))})' "$1" 2>/dev/null; }
es() { [ "$(campo "$1")" = "$2" ]; }
login() { [ "$(curl -s -o /dev/null -w '%{http_code}' -m 3 -X POST -H 'Content-Type: application/json' -H "X-Pin: $1" -d '{}' http://127.0.0.1/api/login)" = "$2" ]; }
pin() { sed -n 's/.*"pinTecnico": *"\([0-9]*\)".*/\1/p' /var/lib/xr18web/config.json; }
hijo() { pgrep -u xr18web -f 'app/server.js'; }
padre() { systemctl show -p MainPID --value xr18web; }
cambia() { local a; a=$("$1"); [ -n "$a" ] && [ "$a" != 0 ] && [ "$a" != "$2" ]; }

# La consola (simulador) va en su propia red virtual, como si fuera otro equipo: así el cortafuegos se prueba de verdad.
ip netns add consola; ip link add xr0 type veth peer name xr1 netns consola
ip addr add 192.168.77.1/24 broadcast + dev xr0; ip link set xr0 up
FUERA='ip netns exec consola'
$FUERA ip addr add 192.168.77.2/24 broadcast + dev xr1; $FUERA ip link set xr1 up; $FUERA ip link set lo up; $FUERA ip route add default via 192.168.77.1
NODO=$(command -v node); $FUERA "$NODO" "$RAIZ/simulador.js" >"$T/sim.log" 2>&1 & SIM=$!
trap 'kill $SIM 2>/dev/null; ip netns del consola' EXIT
cat > "$T/mdns.js" <<'JS'
// Pregunta por mezcla.local desde la otra red, como un móvil.
const s = require('dgram').createSocket('udp4'), q = Buffer.concat([Buffer.from([0, 7, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 6]), Buffer.from('mezcla'), Buffer.from([5]), Buffer.from('local'), Buffer.from([0, 0, 1, 0, 1])]);
s.on('message', (m) => { const ip = [...m.subarray(-4)].join('.'); console.log(ip); process.exit(ip === '192.168.77.1' ? 0 : 1); });
s.send(q, 5353, '224.0.0.251'); setTimeout(() => process.exit(1), 3000);
JS
tar -xzf "$PAQ" -C "$T"; D=$(echo "$T"/XR18Web-Linux-*)
prueba 'el paquete no lleva usuario ni configuración ajena' bash -c "tar -tvzf '$PAQ' | grep -vq ' root/root ' && exit 1; ! find '$D' -name config.json -o -name datos.json | grep -q ."

echo '— Instalación sin preguntas'
bash "$D/instalar.sh" --desatendido | tee "$T/inst.log"
prueba 'servicio activo y habilitado' bash -c 'systemctl is-active xr18web && systemctl is-enabled xr18web'
prueba 'responde en el puerto 80' es puerto 80
prueba 'corre como xr18web, sin root' bash -c "[ \"\$(ps -o user= -p $(padre))\" = xr18web ]"
prueba 'encuentra la consola sola' hasta 30 es consola.conectada true
prueba 'y es la de la otra red' es consola.ip 192.168.77.2
prueba 'config.json solo lo lee el servicio' bash -c '[ "$(stat -c "%U %a" /var/lib/xr18web/config.json)" = "xr18web 600" ]'
PIN=$(pin)
prueba 'el PIN mostrado es el guardado' grep -q "PIN del técnico: $PIN" "$T/inst.log"
prueba 'PIN bueno 200' login "$PIN" 200
prueba 'PIN malo 403' login 00000 403
prueba 'mDNS activo' es mdns.activo true
prueba 'mezcla.local se resuelve (Avahi)' hasta 10 avahi-resolve -4 -n mezcla.local
prueba 'evita el reposo' bash -c 'systemd-inhibit --list | grep -q "Monitores XR18"'
prueba 'puede escribir la app (actualizaciones)' nsenter -t "$(padre)" -m setpriv --reuid xr18web --regid xr18web --clear-groups sh -c 'touch /opt/xr18web/app/x && rm /opt/xr18web/app/x'
prueba 'no puede cambiar Node ni el sistema' bash -c "! nsenter -t $(padre) -m setpriv --reuid xr18web --regid xr18web --clear-groups sh -c 'touch /opt/xr18web/bin/x || touch /etc/x'"

echo '— Caídas'
A=$(hijo); kill -9 "$A"; prueba 'si se cae el servidor, vuelve' hasta 20 cambia hijo "$A"
A=$(padre); kill -9 "$A"; prueba 'si se cae el servicio, vuelve' hasta 20 cambia padre "$A"
prueba 'y se reconecta a la consola' hasta 40 es consola.conectada true
prueba 'queda un solo servidor' bash -c '[ "$(pgrep -c -u xr18web -f app/server.js)" = 1 ]'

echo '— Reinstalar con preguntas, con ufw activo'
ufw allow 22/tcp >/dev/null; ufw --force enable >/dev/null
printf '12\n778899\nn\n' | bash "$D/instalar.sh" | tee "$T/inst2.log"
prueba 'rechaza un PIN corto y guarda el nuevo' bash -c "grep -q 'de 4 a 8 cifras y no ser' '$T/inst2.log' && [ '$(pin)' = 778899 ]"
prueba 'conserva el nombre en la red' grep -q '"nombreRed": "mezcla"' /var/lib/xr18web/config.json
prueba 'sin aviso de reposo si se dice que no' bash -c '! systemctl is-active xr18web-despierto'
prueba 'reglas de ufw solo para redes privadas' bash -c 'ufw status | grep -E "^80/tcp +ALLOW +192.168.0.0/16" && ! ufw status | grep -E "^80/tcp .*Anywhere"'
prueba 'encuentra la consola con el cortafuegos' hasta 40 es consola.conectada true
prueba 'un móvil entra con el cortafuegos' $FUERA curl -fsS -m 5 -o /dev/null http://192.168.77.1/
prueba 'un móvil resuelve mezcla.local con el cortafuegos' hasta 5 $FUERA "$NODO" "$T/mdns.js"
prueba 'el resto de puertos sigue cerrado' bash -c "python3 -m http.server 9000 >/dev/null 2>&1 & o=\$!; sleep 1; ! $FUERA curl -s -m 3 -o /dev/null http://192.168.77.1:9000/; r=\$?; kill \$o; exit \$r"
printf '\n\n' | bash "$D/instalar.sh" >"$T/inst3.log"
prueba 'Enter mantiene el PIN' bash -c "[ '$(pin)' = 778899 ]"
prueba 'no duplica reglas' bash -c '[ "$(ufw status | grep -cE "^80/tcp ")" = 4 ]'

echo '— Puerto 80 ocupado'
systemctl stop xr18web; python3 -m http.server 80 >/dev/null 2>&1 & OTRO=$!
sleep 1; printf '\n\n' | bash "$D/instalar.sh" >"$T/inst4.log"
P=8099; prueba 'usa el 8099 y lo dice' bash -c "grep -q 'se usa el 8099' '$T/inst4.log'"
prueba 'responde en el 8099' es puerto 8099
prueba 'abre el 8099 y cierra el 80' bash -c 'ufw status | grep -qE "^8099/tcp" && ! ufw status | grep -qE "^80/tcp"'
kill $OTRO; unset P

echo '— Desinstalar'
printf 'n\n' | bash /opt/xr18web/desinstalar.sh >/dev/null; prueba 'si se dice que no, no toca nada' systemctl is-active xr18web
printf 's\nn\n' | bash /opt/xr18web/desinstalar.sh
prueba 'quita la app y conserva los datos' bash -c '[ ! -e /opt/xr18web ] && [ -f /var/lib/xr18web/config.json ]'
prueba 'quita el servicio' bash -c '! systemctl cat xr18web && ! pgrep -u xr18web'
prueba 'quita las reglas' bash -c '! ufw status | grep -E "8099|5353|10024"'
bash "$D/instalar.sh" --desatendido >/dev/null; prueba 'reinstalar recupera el PIN' bash -c "[ '$(pin)' = 778899 ]"
printf 's\ns\n' | bash /opt/xr18web/desinstalar.sh >/dev/null
prueba 'borra los datos y el usuario si se pide' bash -c '[ ! -e /var/lib/xr18web ] && ! id xr18web && [ ! -e /usr/share/applications/monitores-xr18.desktop ]'
ufw --force disable >/dev/null
echo; [ "$MAL" = 0 ] && echo "Todo bien." || { echo "$MAL fallos."; exit 1; }
