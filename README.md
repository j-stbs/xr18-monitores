# Monitores XR18

Web para la Behringer XR18 con dos modos:

- **Músicos** (`http://IP:8080`): cada uno ajusta **solo su propia mezcla de in-ears** desde el móvil.
  No pueden tocar el PA, los nombres, el procesado ni la mezcla de otro: el servidor bloquea cualquier otro cambio.
  Cada mezcla queda unida al móvil que la eligió; para entrar en una ocupada hay que pedir permiso.
- **Técnico** (`http://IP:8080/tecnico`, con PIN): control completo de la consola desde el navegador.

El servidor cuenta como **un solo cliente** para la consola, se conecte quien se conecte.

**Página con demo y video:** https://j-stbs.github.io/xr18-monitores-manual/ · **Manual:** https://j-stbs.github.io/xr18-monitores-manual/manual.html · **English:** https://j-stbs.github.io/xr18-monitores-manual/en/

## Uso rápido

| Quién | Qué hace |
|---|---|
| **Quien instala** (una vez) | **Windows**: descarga [`XR18Web-Windows.zip`](https://github.com/j-stbs/xr18-monitores/releases/latest/download/XR18Web-Windows.zip), lo descomprime y ejecuta **Instalar.cmd**. **Mac**: descarga [`XR18Web-Mac.zip`](https://github.com/j-stbs/xr18-monitores/releases/latest/download/XR18Web-Mac.zip) y arrastra la app a Aplicaciones. **Linux**: descarga [`XR18Web-Linux.tar.gz`](https://github.com/j-stbs/xr18-monitores/releases/latest/download/XR18Web-Linux.tar.gz), descomprímelo y ejecuta `bash instalar.sh`. Preguntan el PIN y el nombre en la red. |
| **El día del servicio** | Enciende la XR18 y el PC. El servidor arranca solo. En la vista del servidor (acceso del escritorio), *Consola* debe decir **Conectada**. |
| **Músicos** | Se conectan a la misma Wi-Fi que el PC y abren `mezcla.local/` (o la IP, o el QR). Eligen su mezcla y **arrastran** los faders. ★ fija sus canales arriba, ↶ deshace y *Mi mezcla* guarda y carga. |
| **Técnico** | `mezcla.local/tecnico` + PIN. Capas LR / Mezclas / FX, páginas de canales y editor de canal (toca el nombre). En *Herramientas*: mensajes, dispositivos, ganancia, historial, escenas, grupos, salidas, efectos y ruteo. También **Acoples**. |
| **Actualizar** | Cuando aparece «Nueva versión disponible en GitHub», pulsa *Actualizar ahora* fuera del servicio. Si la versión nueva falla, vuelve sola a la anterior. |

### Qué está probado y qué no

Probado con una XR18 real (firmware 1.16): conexión, mezclas, medidores, EQ, escenas y ruteo. Lo nuevo de la 1.1 se ha probado con el
simulador, la app de Mac en un equipo con Apple Silicon y la instalación en Linux en máquinas de prueba con Ubuntu. **Sin probar todavía**:

- con la consola real: la mezcla unida a cada móvil, las mezclas guardadas y grabar desde la app;
- muchos móviles a la vez en un directo largo;
- Linux con la consola real, con escritorio o en una Raspberry Pi;
- el instalador de la 1.1 en Windows, la app en un Mac con Intel y otras consolas de las series X AIR y M AIR.

Pruébalo en un ensayo antes de un directo y guarda una escena de tu consola. Se ofrece tal cual, sin garantía (licencia MIT).
Proyecto independiente, sin relación con Behringer: marcas, licencias de terceros y privacidad en [AVISOS.md](AVISOS.md).

El resto de este README es la referencia técnica.

## Puesta en marcha

1. El ordenador con Node.js tiene que estar en la misma red que la XR18. Lo ideal es un router dedicado
   conectado a la XR18 por cable: cuando la consola crea su propia WiFi (*Access Point*), no deja que los equipos
   conectados se comuniquen entre sí, y los móviles no llegan al ordenador.
2. La primera vez se crea `config.json` con un PIN de 6 cifras al azar, que sale en la terminal. Cámbialo ahí si quieres (`"pinTecnico"`).
3. En esta carpeta: `npm start` (mejor `caffeinate -i npm start` para que el Mac no se duerma).
4. La terminal muestra las direcciones de músicos y técnico, y cada dispositivo que se conecta.

### En Windows 10/11 (instalador con arranque automático)

1. En el Mac (o en cualquier equipo con Node.js): `npm run empaquetar:windows`.
   Crea `dist/XR18Web-Windows.zip` con la app y Node.js LTS para Windows (verificado con SHA-256).
2. En el PC con Windows: descomprimir el ZIP y doble clic en **Instalar.cmd** (pide permisos de administrador).
   El instalador pregunta el PIN, el nombre en la red (`mezcla` → `mezcla.local`), si evitar el reposo
   y si abrir la vista del servidor al iniciar sesión. Instrucciones para quien instala: `windows/LEEME.txt`.
3. Queda instalado:
   - un **servicio** (tarea programada «Monitores XR18», cuenta SYSTEM) que arranca con Windows, sin iniciar sesión;
     `servicio.js` vuelve a lanzar el servidor si se cae;
   - la app en `C:\Program Files\XR18Web` y los datos en `C:\ProgramData\XR18Web`
     (`config.json`, escenas y `registro\servidor.log`), con permisos solo para administradores;
   - una regla del cortafuegos que solo admite la red local, y el puerto 80, para que la dirección no lleve `:8080`;
   - el acceso «Monitores XR18 - Servidor» y una entrada en *Aplicaciones instaladas* (para desinstalar).
4. Volver a ejecutar Instalar.cmd con un paquete nuevo actualiza la app y conserva la configuración y las escenas.

### En Mac (app en la barra de menús)

1. En un Mac con las herramientas de Apple: `npm run empaquetar:mac`. Crea `dist/XR18Web-Mac.zip` con «Monitores XR18.app» (Apple
   Silicon e Intel), que lleva dentro Node.js LTS y el grabador USB compilado. Instrucciones para quien instala: `mac/LEEME.txt`.
2. `mac/Monitores.swift` pregunta el PIN y el nombre, copia la app a `~/Library/Application Support/XR18Web/app` (ahí se actualiza
   desde GitHub), lanza `servicio.js` con el puerto 80, evita el reposo y ofrece arrancar al iniciar sesión.
3. Va firmada solo «ad hoc»: la primera vez hay que permitirla en *Ajustes del Sistema → Privacidad y seguridad*.

### En Linux (servicio de systemd)

1. `npm run empaquetar:linux` crea `dist/XR18Web-Linux.tar.gz`, con Node.js LTS para x86-64 y ARM de 64 bits. Instrucciones para
   quien instala: `linux/LEEME.txt`.
2. `linux/instalar.sh` pregunta el PIN, el nombre en la red y si evitar el reposo. Deja la app en `/opt/xr18web`, los datos en
   `/var/lib/xr18web` y el servicio `xr18web`, con un usuario propio que solo puede escribir en esas carpetas y abrir el puerto 80.
   Si `ufw` o `firewalld` están activos, añade reglas solo para redes privadas. `--desatendido` instala sin preguntas.
3. `herramientas/probar-linux.sh` lo prueba de principio a fin contra el simulador; GitHub Actions lo ejecuta en cada cambio
   (`.github/workflows/linux.yml`), y comprueba que el servidor arranca en Debian, Fedora, Rocky Linux, openSUSE y Arch.

### Direcciones fáciles y vista del servidor

- El servidor responde por **mDNS** como `http://mezcla.local` (`"nombreRed"` en config.json; `""` lo desactiva).
  Funciona en iPhone, iPad, Mac y Windows; en Android depende de la versión, por eso también se muestran la IP y un **QR**.
- Si el puerto pedido está ocupado, el servidor usa el 8099 y lo avisa.
- **Vista del servidor**: `http://localhost/servidor` desde el propio equipo (sin PIN) o desde otro con el PIN del técnico.
  La vista del técnico se abre desde aquí en otra ventana. Muestra:
  - la dirección grande y un QR para músicos y técnico;
  - el estado de la consola (IP y firmware) y los dispositivos conectados;
  - el estado del servicio, las actualizaciones y el registro en vivo;
  - un botón para reiniciar el servidor.

### Actualizaciones desde GitHub

- Al arrancar y cada 6 h (cada 30 min si no hay internet), el servidor consulta la última *release* del repositorio.
  El repositorio sale de `"repository"` en package.json o de `"github": "usuario/repo"` en config.json.
  Si no hay *releases*, consulta la etiqueta `vX.Y.Z` más alta. Para un repositorio privado: `"githubToken"`.
- Si hay una versión mayor que la de `package.json`, aparece **«Nueva versión disponible en GitHub»** con las notas.
  Sale en la vista del técnico (tarjeta en la esquina y *Herramientas → Actualizaciones*) y en la del servidor.
  **Nunca se instala sola**: solo con «Actualizar ahora».
- Al actualizar:
  - se descarga el ZIP de esa versión y se comprueba que su package.json coincide y que los `.js` compilan;
  - se guarda una copia de la versión actual en `version-anterior/` y se escriben los archivos nuevos
    (solo los `.js`, `.json` y `.md` de la raíz y `public/`; nunca `config.json`, `datos.json` ni las escenas);
  - el servidor se reinicia y todas las pantallas se recargan solas;
  - si la versión nueva no arranca 3 veces seguidas, `servicio.js` **vuelve sola a la anterior**, avisa,
    y esa versión ya no se vuelve a ofrecer.
- Solo se puede actualizar así cuando funciona como servicio o desde la app de Mac. Una copia con `.git` se actualiza con `git pull`.
- **Publicar una versión**:
  1. sube `"version"` en package.json y haz un commit;
  2. crea la etiqueta `vX.Y.Z` y súbela con `git push --tags`;
  3. crea la *release* en GitHub; el texto que pongas es el que se ve en el aviso. Adjunta `dist/XR18Web-Windows.zip`,
     `dist/XR18Web-Mac.zip` y `dist/XR18Web-Linux.tar.gz` con esos mismos nombres: los botones de descarga de la página apuntan a ellos.

  La etiqueta tiene que coincidir con package.json. Si no coincide, la actualización se rechaza.

## Músicos

- Eligen su mezcla (se recuerda). Enlace directo: `http://IP:8080/?mix=3`.
- **Móvil en vertical**: lista, una fila por canal con fader horizontal, medidor y dB; el volumen general queda fijo abajo.
- **Tablet / ordenador** (y móvil en horizontal): tiras verticales por **páginas**, sin scroll horizontal.
  Barra superior: ‹ › (o deslizar, o flechas del teclado), grupos para saltar a su página y **Todos**
  para ver todos los canales a la vez (tiras más estrechas, en 1–3 filas).
- En cualquier fader **hay que arrastrar**: un toque accidental no cambia nada. La rueda del ratón y el trackpad no mueven parámetros (solo desplazan la página).
  **Doble toque** en un fader: pregunta si llevarlo a 0 dB (*Sí, a 0 dB* / *Cancelar*; se cierra sola a los 6 s).
  El técnico lo tiene en todos los controles con 0 dB: faders, envíos, ganancia, EQ (barras y puntos de la curva), ajuste de USB,
  compresor y perillas de los efectos. El panorama vuelve al centro. Donde el volumen puede subir de golpe, pregunta antes; en la EQ y las
  ganancias que a 0 dB quedan neutras, no. El umbral del gate no lo tiene: a 0 dB cerraría el canal.
- ★ fija "mis canales" en un grupo al principio. Desde el enlace: `?mix=5&fav=ch13,ch14` (ideal para un QR).
- Grupos plegables (toca el nombre vertical del grupo; plegado se ve de otro color, con el número de canales dentro).
  Botón **Compacta** con tres vistas: normal → compacta (tiras más estrechas) → **2 filas** (todos los canales en
  pantalla, mitad y mitad; no en el móvil en vertical). Y ⛶ pantalla completa.
  En iPhone: Compartir → *Añadir a pantalla de inicio*.

## Técnico (PIN)

- **Capas**: Principal (LR), Mezcla 1–6 y FX 1–4. Los faders controlan lo que elijas.
  Tiras por páginas en cualquier pantalla (en el móvil, unas 4 por página), con **Todos** en tablet/PC.
  En cada tira, **S** (solo) encima de **M** (mute), a todo el ancho; en pantallas bajas (móvil en horizontal), lado a lado.
- **Editor de canal** (toca el nombre de un canal): a la izquierda el fader del canal en la capa elegida
  (en el móvil, arriba en horizontal) con M/S; abajo, la **barra de canales** con su medidor y mute para
  saltar a otro canal sin cerrar (se queda en la misma pestaña). También ‹ › en la cabecera o ← →.
  Las pestañas Gate/EQ/Compresor llevan un punto verde si ese bloque está encendido.
  **De fábrica** (cabecera) devuelve el canal, entero o por partes, a los valores con los que sale la consola, y se puede deshacer
  (valores en `fabrica.js`, leídos de canales sin tocar de una XR18 real);
  **Copiar a…** (cabecera) copia paso alto, gate, EQ o compresor a otros canales (p. ej. VOX 1 → VOX 2-4);
  los canales con el mismo nombre llegan marcados. No copia ganancia ni phantom. Cada canal guarda su Deshacer.
  Mute (M), solo (S) y panorama por tira; buses, FX sends y Main LR.
- **Toca el nombre de un canal** para abrir su panel:
  - **Canal**: todo de un vistazo, como la pestaña Channel de X AIR Edit (menos el Auto Mix): Main L/R, panorama, DCA, grupos de
    mute, retorno y ajuste de USB, 48V, polaridad, enlace estéreo, inserción de FX, gate y compresor con su reducción en vivo,
    EQ con paso alto, y los envíos a las 6 mezclas y a los 4 efectos.
  - **Main L/R** apagado: el canal no se oye en la sala. En la capa Principal la tira lleva la etiqueta **Sin Main**.
  - Entrada: ganancia, 48V, polaridad, HPF, enlace estéreo y retorno USB con su ajuste.
  - Entrada: medidor grande de nivel para ajustar la ganancia (zona recomendada de picos: −18 a −6 dB) y acceso
    directo al asistente de ganancia solo para ese canal (empieza a medir al abrirlo).
  - Gate y compresor, con gráfica de transferencia y el nivel en vivo. El compresor tiene todo lo de la consola:
    detección, envolvente, hold, señal de control (sidechain) con su filtro e inserción de un efecto (FX 1A–4B).
  - EQ de 4 bandas con curva (arrastra los puntos) y **RTA** del canal superpuesto.
  - Nombre y color del canal (se guardan en la consola).
- **Editor de salidas** (toca el nombre de una mezcla o de Main LR, o *Herramientas → Salidas*): nombre y color,
  fader y medidor, y estas pestañas:
  - Envíos (solo mezclas 1–6): cuánto manda cada canal, el aux y los retornos de FX a esa mezcla, con su medidor,
    el aviso de canal silenciado y el panorama si la mezcla es estéreo. Es lo mismo que ajusta el músico en su móvil.
    Arriba, **Qué ve el músico**: si la mezcla se ofrece a los músicos y qué canales le aparecen (botón por canal,
    *Ver todos* / *Ocultar todos*). Se aplica al momento en los móviles conectados y se guarda en `datos.json`.
    Un canal oculto sigue sonando con su nivel; el servidor rechaza que el músico lo mueva. En estéreo, el par
    enlazado se configura en la mezcla impar.
  - EQ: paramétrica de 6 bandas con curva, analizador (RTA de esa salida) y las muescas del detector de acoples;
    o gráfica / TrueEQ de 31 bandas (`/eq/mode`, `/geq/20…20k`).
  - Compresor completo, como en los canales.
  - Inserción de un efecto (FX 1–4) en la salida, por ejemplo un GEQ o un limitador.
- **Editor de efectos** (toca un retorno o un envío de FX, o *Herramientas → Efectos*): FX 1–4 con el tipo
  (los 61 de la XR18, agrupados), el envío (master), el retorno y cuánto manda cada canal a ese efecto. Cada efecto se ve como el frente de un aparato
  de rack: perillas, botones con LED, medidores y LED de entrada y salida del efecto (`/meters/3`, solo mientras el
  editor está abierto) y una pantalla que dibuja lo que hace: cola de la reverb (predelay y decaimiento), ecos del
  retardo con su realimentación, onda de la modulación a su velocidad, rotor del Leslie, semitonos del pitch o, en
  el resto, la entrada y la salida de los últimos segundos (en dinámica y de-esser, salida − entrada). Los GEQ, con
  barras de 31 bandas. Avisa si el efecto está insertado en un canal o una salida. La tabla de tipos está en
  `public/efectos.js`, generada con `herramientas/generar-efectos.py` a partir de datos públicos (créditos en el
  archivo); `npm run probar` comprueba con la consola los tipos de cada parámetro.
- **Grupos**: crea y nombra grupos (Batería, Voces…) y asigna canales. Se guardan en `datos.json`
  y los ven también los músicos.
- La app usa siempre el modo oscuro (mejor en escenario).

## Herramientas para el directo (técnico)

En la cabecera, **Herramientas ▾** (☰ en el móvil). El menú va por grupos: *En directo*, *Sonido*, *Consola* y *Aplicación*.
En el móvil sale desde abajo.

- **Mensajes a músicos**: texto libre o frases rápidas ("Siguiente canción"…), para todos, una mezcla o un
  dispositivo. Al músico le aparece a pantalla completa hasta que pulsa *Entendido*; el técnico ve quién lo vio.
- **Dispositivos**: quién está conectado, con qué equipo, en qué mezcla y desde cuándo, y qué mezclas no tienen a nadie.
- **Asistente de ganancia**: mide el pico de cada entrada mientras tocan y propone la ganancia para dejarlo en
  −12 dB (o −18 dB con más margen). Aplica solo a los canales marcados. También para un solo canal desde
  el editor de canal (Entrada o Asistente): muestra solo ese y empieza a medir.
- **Historial y deshacer**: cada cambio con quién lo hizo (técnico o la mezcla del músico) y un botón para
  deshacerlo. Un arrastre de fader es un solo cambio. También anota escenas cargadas y muescas del detector de acoples.
- **Escenas** y **Grupos** (que ahora incluye los nombres de los grupos de mute).
- **Ruteo** (como In/Out de X AIR Edit), con pestañas:
  - *Entradas*: de qué entrada toma cada canal (`/ch/NN/config/insrc`), o si toma un retorno USB (`preamp/rtnsw` y
    `config/rtnsrc`). Pregunta antes de cambiar un canal con señal.
  - *USB*: qué manda la consola al ordenador por los 18 canales USB (`/routing/usb`).
  - *Salidas Aux* (`/routing/aux`) y *Main y auriculares* (`/routing/main`).
  - Las direcciones vienen de la documentación de la comunidad: `npm run probar` las lee y las comprueba
    (apartados 3b y 8a). Los retornos USB de los FX 1–4 no están en la página.
- **Grabar por USB**: elige *Después de la EQ* o *Sin procesar* y pulsa **Grabar**. Si el servidor está en un Mac conectado a la
  consola por USB, prepara la consola (canales 1–16 en USB 1–16 y Main L/R en 17/18), graba un WAV por canal en
  `grabaciones/`, devuelve el ruteo USB y hace una copia sin chasquidos (`POST /api/grabar`, módulo `grabador.js`). Mientras
  graba, la cabecera muestra el tiempo. El servidor se tiene que lanzar desde una app con permiso de micrófono (Terminal).
  Para grabar con otro programa u ordenador hay cinco pasos plegables; el ruteo anterior se guarda y sobrevive a un
  reinicio (`POST /api/grabarusb`).
- **Ruteo → Ultranet (DN4816-O)**: qué sale por cada una de las 16 salidas Ultranet (`/routing/p16/01–16/src` y `/pos`), con
  el nivel de cada salida (`/meters/5`) y un preajuste para in-ears (Mezclas 1–6 en 1–6, Main L/R en 7–8). Con una
  Midas DN4816-O son 16 salidas XLR. No añade mezclas. La tabla de fuentes está en `public/ultranet.js` y
  `npm run probar` la comprueba con la consola (salidas 15 y 16).

Además:
- **Aviso de saturación**: ⚠ en la tira (y en el nombre de su grupo arriba) durante 15 s cuando un canal o salida llega a −1 dBFS.
- **DCA** (capa Principal, grupo "DCA") y **grupos de mute** (botones 1–4 junto a las páginas). Toca el nombre de
  un DCA para cambiar nombre y color y elegir sus canales (un botón por canal). Toca **Mute** junto a los botones
  para lo mismo con los grupos de mute: nombre, silenciar y canales de cada grupo. También desde el editor de canal
  → pestaña **Asignar**. Un canal silenciado por un grupo se ve atenuado.
  Direcciones por confirmar con la consola real: `node diagnostico.js` las prueba.

## Escenas (técnico)

Botón **Escenas**: guarda la escena actual con un nombre, la descarga como archivo (`.xr18.json`), sube un archivo
descargado antes y la carga en la consola. Al cargar eliges qué partes aplicar: nombres y colores, Main LR,
mezclas de monitores, procesado de canales, procesado de las salidas (EQ, GEQ, compresor e inserción), efectos, ganancia y 48V (desmarcado por defecto), ruteo (desmarcado por defecto) y los grupos,
EQ 1/EQ 2 y qué ve cada músico (de la app). Antes de cargar se guarda sola una copia "Antes de cargar…" para poder volver atrás (se conservan las 5 más recientes; las escenas guardadas a mano no se borran).
Las escenas viven en la carpeta `escenas/` junto al servidor (o `XR_ESCENAS`). Son de esta app: no son los
snapshots internos de la XR18 ni los `.scn` de X AIR Edit.

## Analizador

El servidor analiza el espectro del canal abierto en el panel.

- **Fuente**: por defecto, el RTA de la consola por WiFi. Si el Mac está conectado por USB a la XR18
  y `audioUSB.activo` es `true`, usa el audio por USB a más resolución (necesita `brew install ffmpeg`).
- **EQ → Analizador**: espectro promediado detrás de la curva. Los picos que sobresalen salen marcados
  en rojo y como botones "Cortar −5 dB", que colocan una banda estrecha en esa frecuencia.
- En la EQ y en el asistente, cada banda se dibuja en su color además de la curva total, para ver qué hace cada una.
- **Asistente ✦**: elige perfil, pulsa *Escuchar* mientras el músico canta o toca
  (6–12 s) y revisa la propuesta de HPF, EQ y compresor. Desmarca lo que no quieras y aplica.
  - Perfiles: voces (voz cantada, coros, voz hablada), batería (bombo, caja, tom, overheads/platos) e
    instrumentos (bajo, guitarra eléctrica, guitarra acústica, teclado/piano, viento). Cada uno tiene su
    paso alto, las zonas de EQ típicas de ese instrumento y su compresor. En la batería, una puerta
    desmarcada para probar; en overheads, guitarra eléctrica y teclado, el compresor llega desmarcado.
  - Bombo tiene dos perfiles: **con pegada** (por defecto; curva marcada que siempre se propone) y **suave** (corrige solo lo que sobra o falta).
  - El perfil se elige solo por el nombre del canal (Kick/Bombo, Snare/Caja, OH, Bass, Gtr, Keys, Sax,
    Coros, Speech/Pastor, Vox…) y se recuerda el que elijas para cada canal.
  - Guion para quien prueba: frases a decir (voz hablada: con P y B, con S y pausas entre frases), partes a
    cantar o qué tocar (p. ej. bombo: golpes sueltos y luego un ritmo). La frase que toca se ilumina mientras escucha, tras una cuenta atrás de 3 s.
  - Indicaciones en vivo con el medidor del canal: si llega señal antes de empezar y, durante la escucha, si
    satura, si no llega voz, si llega flojo o si va bien (y las pausas detectadas con voz hablada).
  - Al terminar, la calidad de la toma (buena, saturó, poca señal, floja o pocas pausas) para saber si repetir.
    Botón *Ajustar ganancia* para ese canal.
- Tanto "Cortar" como "Aplicar" tienen **Deshacer** (vuelve a los valores de antes).
- Es un punto de partida: escucha siempre el resultado.

## EQ 1 / EQ 2 por canal

Para cuando dos personas usan el mismo micrófono (por ejemplo, la voz principal y otra cantante).

- En la pestaña **EQ** del canal: botones **EQ 1** y **EQ 2**, cada uno con su nombre ("Voz principal", "Ana").
- Cada EQ guarda las 4 bandas y el paso alto. Al cambiar, el ajuste actual queda guardado y se carga el otro.
- La primera vez, EQ 2 empieza como copia de EQ 1.
- Si un canal tiene las dos, su tira muestra cuál está activa (o su nombre).
- Se guardan en `datos.json`. Se escribe de forma segura (un corte de luz no lo deja a medias); si al arrancar
  no se puede leer, se aparta como `datos.json.danado-…` en vez de perderlo.
- Deshacer del asistente devuelve la EQ y el paso alto a la EQ donde se aplicaron, aunque después se haya
  cambiado a mano a la otra.

## Detector de acoples (en las salidas)

Botón **Acoples** en la cabecera. Funciona como un *feedback destroyer* en cada salida:
**Main LR y Mezclas 1–6**, cada una con su propio detector y sus muescas estrechas (Q 10, la más
estrecha de la XR18) en la **EQ de 6 bandas de esa salida**. Un par de mezclas enlazadas cuenta como una salida estéreo.

- Activa o desactiva cada salida con su casilla. Las de in-ears no acoplan por el aire:
  desactivarlas hace que las demás se revisen más a menudo.
- El RTA de la consola analiza una fuente cada vez, así que el servidor **rota** por las salidas activas
  (~1,3 s cada una; más si ve un pico sospechoso). Al **mover el fader** de una salida, se queda escuchándola unos segundos.
- **Situación**: *Prueba de sonido* (sin música, más sensible) o *En vivo* (más exigente, para no confundir notas largas).
- **Modo**: *Proponer* (confirmas cada corte) o *Automático*.
- Solo usa bandas libres (a 0 dB, que no sean low/high cut); nunca toca las que ya tienes ajustadas.
- Primer corte −6 dB; si el acople sigue, se profundiza de 3 en 3 hasta la profundidad máxima elegida.
- **Ring-out en la prueba de sonido**: sin música, sube poco a poco el fader de una salida hasta que acople;
  el detector lo localiza y corta. Repite hasta tener margen, salida por salida.
- **Asistente de ring-out** (*Herramientas → Ring-out*, o el botón *Ring-out* de cada salida), en 4 pasos: elegir la salida, preparar la
  sala (comprueba EQ, mute, bandas libres y silencio), escuchar y resultado. La app sube sola el fader 1 dB cada 1,2 s, hasta
  12 dB por encima del nivel de partida. Cada acople se corta con una muesca (aunque el panel esté en *Proponer*)
  y el fader baja 4 dB; luego sigue. Para en el tope, tras 4 muescas o si ya no puede cortar más.
  Al final dice dónde acopló, cuánto volumen se ganó y cuánto margen queda sobre tu nivel, y deja el fader en tu
  nivel de antes o 6 dB bajo el acople si tu nivel estaba demasiado cerca. Si tocas el fader, sigues tú a mano.
  Cerrar el asistente detiene la prueba. También se detiene, y baja el fader, si pasa 1 s sin llegar el analizador de la consola. Si el detector estaba apagado, se enciende solo para el ring-out y se vuelve a apagar.
- Panel compacto: una fila por salida con sus 6 bandas de EQ como casillas. Naranja = muesca del detector
  (frecuencia y dB), gris = banda que usas tú (no se toca), vacía = libre. Los acoples pendientes aparecen en la fila.
- Toca una muesca naranja para quitarla, o **Borrar todas las muescas**. Lo quitado no se vuelve a cortar
  durante 20 s (en *Auto*, si el acople sigue después, vuelve a cortarlo). Las bandas del detector se recuerdan en `datos.json`.
- El zumbido de la red eléctrica (100/120 y 200/240 Hz) no cuenta como acople salvo que esté creciendo.
- Si estaba en marcha, sigue en marcha al reiniciar el servidor.
- La frecuencia se calcula con precisión (interpolación del pico), pero la XR18 la ajusta en pasos de
  ~1/20 de octava, así que se muestra también la frecuencia real de la muesca.
- Mientras el detector está activo, el analizador de los canales (EQ y asistente) no está disponible.
- Números de fuente del RTA de la XR18 (comprobados con la MIX-APP): canales 1–16 = 0–15, Bus 1–6 = 21–26,
  Main LR = 31. Si otro firmware los cambiara, se corrigen con `rtaSalidas` en `config.json`, por ejemplo
  `"rtaSalidas": {"lr": 31, "b1": 21}`. Las salidas deben tener la EQ en modo paramétrico (PEQ).
- Si alguien abre el RTA en la MIX-APP o en X AIR Edit mientras el detector está activo, los dos se
  pelean por la fuente del RTA: mejor no usarlo a la vez.

## Seguridad

Pensado para una red local de confianza, sin publicarlo en internet: el tráfico va por HTTP, sin cifrar.

- **PIN**: tras 5 PIN distintos equivocados desde un equipo, espera de 30 s que se dobla hasta 15 min; hay también un tope para toda la red.
- **Mezclas**: cada navegador tiene una clave propia (cabecera `X-Disp`); el servidor guarda solo su huella y la mezcla que eligió. Caduca a las 12 h sin conectarse. Se quita en *Herramientas → Dispositivos*.
- **Otras páginas web** abiertas en un equipo de la red no pueden mandar órdenes: solo se aceptan peticiones JSON del mismo origen y con un `Host` conocido (`hostsPermitidos`).
- El canal en vivo del técnico (dispositivos, historial, grabación) pide una clave que solo se da con el PIN.
- `config.json` y `datos.json` se guardan solo para el usuario que ejecuta el servidor (0600), y están en `.gitignore`.

Para avisar de un fallo de seguridad, abre una incidencia sin los detalles y te diremos por dónde contarlos en privado.

## Cómo está organizado el código del técnico

La pantalla del técnico son módulos de JavaScript en `public/tecnico/`, sin compilar nada. `tecnico.html` carga `principal.js`, que carga los demás:

| Módulo | Qué contiene |
|---|---|
| `principal.js` | Arranque y conexión |
| `estado.js` | Lo que comparten los módulos: capa elegida, ficha abierta y qué repintar (`ui`) |
| `controles.js`, `textos.js`, `graficas.js`, `piezas.js`, `usb.js` | Piezas comunes: barras y botones, nombres y formatos, curvas de EQ y dinámica, trozos de ficha, fuentes y niveles USB/Ultranet |
| `mesa.js` | PIN, capas, tiras y botones de mute |
| `ficha.js` | El diálogo de las fichas: teclas, repintado y cierre |
| `canal.js`, `canal-pestanas.js`, `canal-eq.js`, `canal-asistente.js` | Ficha de canal y sus pestañas |
| `salidas.js`, `efectos.js`, `efectos-frente.js` | Fichas de salidas y efectos |
| `nombres.js`, `copiar.js`, `fabrica.js`, `grupos.js` | Nombres, DCA, grupos, copiar ajustes y valores de fábrica |
| `herramientas.js` | Menú Herramientas; cada una en su módulo: `musicos.js`, `historial.js`, `ganancia.js`, `ringout.js`, `acoples.js`, `escenas.js`, `ruteo.js`, `grabar.js` |

Al añadir un módulo, añade también su línea `modulepreload` en `tecnico.html` (`npm test` avisa si falta).

## Idiomas

La interfaz está escrita en español. `public/idioma.js` la traduce al inglés en el navegador con `public/idioma-en.js`:
texto en español → texto en inglés, con `{}` para un valor que se deja igual y `{*}` para uno que también se traduce.
Usa el idioma del navegador y se cambia en *Mi mezcla* o en *Herramientas*. Si añades un texto a la interfaz, añade su línea ahí.
Los nombres de canales, mezclas, grupos y escenas no se traducen.

## config.json

| Clave | Qué hace |
|---|---|
| `ipMezcladora` | IP de la XR18. Vacío = autodescubrimiento |
| `puertoWeb` | Puerto de la página (8080; el instalador de Windows pone 80). Si está ocupado se usa el 8099 |
| `mezclas` | Buses que se ofrecen a los músicos, por ejemplo `[1,2,3,4]`. Solo el valor de partida: luego se cambia en el modo técnico (*Envíos → Qué ve el músico*) y manda `datos.json` |
| `canalesOcultos` | Tiras que no ve ningún músico al empezar: `"ch09"`, `"aux"`, `"fx3"`… Igual que `mezclas`: después se decide por mezcla desde el modo técnico |
| `permitirVolumenGeneral` | `false` para que los músicos no muevan el volumen general de su bus |
| `estereo` | `false` (por defecto): mono. `true`: buses enlazados en la consola = mezcla estéreo con panorama |
| `pinTecnico` | PIN del modo técnico. Vacío = modo técnico desactivado (al crear `config.json` se pone uno al azar) |
| `hostsPermitidos` | Otros nombres con los que se entra al servidor, por ejemplo `["monitores.lan"]`. Su nombre `.local`, `localhost` y las direcciones IP ya valen |
| `audioUSB` | Opcional: `{"activo": true, "dispositivo": "XR18"}` para analizar por USB con ffmpeg (solo macOS) |
| `nombreRed` | Nombre mDNS: `"mezcla"` → `http://mezcla.local`. `""` lo desactiva |
| `github` | `"usuario/repo"` para los avisos de versión nueva (si no está en package.json) |
| `githubToken` | Opcional, solo para un repositorio privado |
| `rtaSalidas` | Solo si el RTA usa otros números para las salidas (ver Detector de acoples) |
| `rtaFuente`, `rtaDesplazamiento` | Solo si el diagnóstico indica que el RTA usa otra dirección |

## Manual y video (GitHub Pages)

- La portada (`docs/index.html`) presenta las mezclas individuales, con una demo que sintetiza su música en `docs/demo-audio.js`.
  El manual está en `docs/manual.html`, con capturas en `docs/img/`. La versión en inglés está en `docs/en/`.
  El video sale de `docs/video/index.html` y `escena.js`: una escena 3D (three.js) de 1920×1080 dirigida por el tiempo.
  Con `?lang=en`, en inglés; con `?t=40`, el instante 40.
- Grabar por USB sin abrir la app (macOS, sin ffmpeg): `npm run grabar`, desde Terminal, con el Mac conectado a la consola por
  USB y a su red. Termina con Ctrl+C. Opciones: `--minutos 90`, `--sin-procesar` (sin EQ), `--canales 3-11,main`,
  `--configurar` (solo preparar la consola), `--restaurar`, `--dejar`, `--sin-consola`, `--sin-reparar`, `--ip`. Unos 9 GB por
  hora con los 18 canales, y otro tanto la copia sin chasquidos.
- Chasquidos en las grabaciones USB: `npm run reparar -- grabaciones/<carpeta>` crea «… reparada» sin tocar la original.
  Quita los silencios de 8 muestras que se intercalan cuando los relojes del Mac y la consola no van a la par, y rellena los
  trozos en los que quedó audio de 250 ms antes. La copia queda unos segundos por hora más corta: tenlo en cuenta con vídeo.
- Regenerar el video: `node herramientas/grabar-video.mjs` (macOS + Google Chrome; codifica con AVFoundation, sin ffmpeg).
  La banda sonora la sintetiza `herramientas/musica-video.mjs` (electrónica, 120 pulsaciones por minuto; los cortes de cámara caen a tiempo) y se une al video con `herramientas/unir-audio.swift`.
  Con instantes (`node herramientas/grabar-video.mjs 3 20 47`) solo saca fotogramas JPG en `dist/video-revision/` para revisar.
- La demo usa «Free Music and Free Beer», de Admiral Bob con SackJo22 (CC BY 3.0). `herramientas/pistas-demo.mjs` prepara el fragmento de `docs/audio/`.
- La página se publica aparte: `docs/` se copia en el repositorio público `j-stbs/xr18-monitores-manual` con `sh herramientas/publicar-manual.sh`.
  Ese repositorio solo contiene `docs/`.
- `docs/` está marcado `export-ignore`: no viaja en los ZIP de las versiones ni en las actualizaciones.

## Pruebas automáticas sin consola

`npm test` (~1 min) levanta el simulador y el servidor con datos temporales y comprueba permisos, orden de los cambios con red lenta,
reintentos, doble toque, memoria e idioma. La parte del navegador necesita Chrome y Node.js 22 o posterior; si faltan, se salta.
GitHub las ejecuta en cada cambio en Windows, Mac y Linux, y además instala, reinstala y desinstala el paquete de Windows
(`.github/workflows/pruebas.yml`).

## Pruebas automáticas con la consola real

Con el equipo conectado a la red de la consola (no hace falta internet):

```
npm run probar                  # pregunta antes de cambiar nada
npm run probar -- --solo-lectura
```

Pasos de la prueba:

1. Busca la consola y mide la latencia.
2. Lee los ~2100 parámetros que usa la app, comprueba sus tipos (también los de cada efecto según su tipo) y guarda una copia.
3. Comprueba los medidores (también los de los efectos) y el RTA.
4. Arranca un servidor de prueba (`mezcla-prueba.local`) y comprueba que conecta y que el mDNS responde.

En modo completo, además:

1. Escribe desde la app un parámetro de cada tipo y comprueba que llega (también GEQ, compresor e inserción de
   las salidas y un ajuste de un efecto cuyo retorno está en silencio; nunca cambia el tipo de efecto).
2. **Qué ve cada músico** (solo permisos, no suena nada): oculta el Aux en la primera mezcla ofrecida y
   comprueba que el músico ya no puede moverlo y que la consola no cambia; luego deja de ofrecer la mezcla
   (envío y volumen general prohibidos) y lo deja todo como estaba.
3. **Copiar ajustes**: copia paso alto, EQ y compresor del canal más distinto al canal en silencio,
   comprueba que llegan a la consola y que *Deshacer* los devuelve.
4. **Canal a valores de fábrica**: lo hace en el canal en silencio, sin tocar ganancia ni phantom, comprueba cada valor
   en la consola y que *Deshacer* los devuelve.
5. Guarda y carga una escena por UDP y comprueba que no se pierde nada.
6. Prueba el asistente (voz y los perfiles de bombo y bajo, que solo se proponen) y el detector de acoples.
   El asistente de ring-out no se prueba solo: sube el volumen hasta que acopla, así que se prueba a mano.
7. Con música:
   - comprueba si el medidor va después de la ganancia y antes del fader;
   - comprueba qué fuente del RTA es cada mezcla (incluida la 6) y cuál es el Main.
8. Opcional: graba 20 s de voz hablada por un micrófono, con la PA como en un culto, y guarda los
   espectros en `voz-sala.json` para ajustar el análisis de la sala con la sala real. Pregunta antes y
   propone el canal de la voz principal; con `--si` solo se hace si se indica el canal (`--voz 1`).

Todo lo que cambia lo deja como estaba, también si se corta con Ctrl+C. Al final puede probar desde un
teléfono conectado a la misma WiFi que el equipo.

El informe queda en `informes/consola-…/informe.txt`. En la misma carpeta queda `copia-consola.json`, que
también se puede subir como escena. Para volver a la copia:
`npm run probar -- --restaurar informes/consola-…/copia-consola.json`.

Preparación para el modo completo:

- Sin nadie con los in-ears puestos y con los altavoces bajos.
- Música por una o dos entradas (mejor en estéreo) enviada al Main y a las mezclas. El resto de canales, en silencio.
- Cerrados el servidor normal de la app, X AIR Edit y la MIX-APP.

## Diagnóstico con la consola real

Algunas direcciones OSC (RTA, solo) no se han podido probar sin la consola. Con la XR18 en la red:

```
node diagnostico.js
```

Busca la consola en la red (o pásale la IP: `node diagnostico.js 10.0.0.25`). La XR18 solo está en
192.168.1.1 cuando ella crea su propio WiFi; conectada a un router tiene otra IP, que el servidor
muestra al conectar. Solo lee, no cambia nada.

Para averiguar qué número de fuente del RTA corresponde a cada canal y salida:

```
node diagnostico.js rta
```

Muestra el número cada vez que cambia. Cambia la fuente del RTA en X AIR Edit o en la app (Canal 1, Canal 2,
Bus 1, Bus 2, Bus 6, Main LR) y anota qué número sale con cada una. También solo lee.

Si X AIR Edit no deja elegir una fuente, `node diagnostico.js rta-prueba` prueba los números 0–47
directamente: cuáles acepta la consola y qué señal ve el RTA en cada uno (compara con los medidores).
Este modo sí cambia la fuente del RTA durante unos 40 s, y al terminar deja la que había. Conviene
que suene música por las salidas (los amplificadores pueden estar apagados). Marca con ✅/❌ qué responde la consola.

## Probar sin consola

`npm run simulador` en una terminal y `XR_IP=127.0.0.1 npm start` en otra.

## Agradecimientos

- [Node.js](https://nodejs.org): todo el servidor funciona con él, sin más paquetes.
- [Patchbay](https://github.com/JannesStroehlein/Patchbay), de Jannes Ströhlein: los datos de todos los efectos.
- [X32-Behringer](https://github.com/pmaillot/X32-Behringer), de Patrick-Gilles Maillot: referencia para entender el protocolo.
- [Open Sound Control](https://opensoundcontrol.stanford.edu), de Matt Wright y Adrian Freed (CNMAT): el protocolo abierto que usa la consola.
- [QR Code generator](https://www.nayuki.io/page/qr-code-generator-library), de Project Nayuki.
- [three.js](https://threejs.org): la escena en 3D del video.
- [«Free Music and Free Beer»](https://ccmixter.org/files/admiralbob77/38104), de Admiral Bob con SackJo22 en ccMixter: la canción de la demo.

Licencias en [AVISOS.md](AVISOS.md).

## Notas

- Para que los músicos oigan bien su mezcla, los envíos de sus buses deberían estar en *pre-fader*.
- Los cambios hechos desde la MIX-APP se ven en tiempo real aquí, y al revés.
