# Avisos legales y componentes de terceros

El código de Monitores XR18 tiene licencia MIT (ver [LICENSE](LICENSE); en los paquetes, `LICENCIA.txt`). Se ofrece tal cual, sin garantía.

## Marcas

Proyecto independiente, sin relación, patrocinio ni aprobación de Behringer. Behringer, XR18, X AIR, Ultranet, Powerplay y los
demás nombres de productos pertenecen a sus dueños (Empower Tribe IP Holdings Ltd. y otros). Aquí solo se usan para indicar con
qué equipo funciona la app o con qué se compara.

*Independent project, not affiliated with, sponsored or endorsed by Behringer. Product names belong to their owners and are
used only to say what the app works with or is compared to.*

## Privacidad

La app funciona en la red local. No tiene cuentas, publicidad ni estadísticas de uso. El servidor guarda en su propio equipo la
configuración, las mezclas, el historial de cambios y un registro técnico con la IP y el tipo de cada dispositivo. Lo único que
consulta fuera es GitHub, para ver si hay una versión nueva. Las grabaciones se quedan en el equipo: antes de grabar a alguien,
avísale y cumple la ley de tu país.

## Componentes incluidos

- **Datos de los efectos** (`public/efectos.js`): derivados de [Patchbay](https://github.com/JannesStroehlein/Patchbay),
  Copyright (c) 2024 Jannes Ströhlein. Licencia MIT.
- **Código QR** (`public/qr.js`): basado en [QR Code generator library](https://www.nayuki.io/page/qr-code-generator-library),
  Copyright (c) Project Nayuki. Licencia MIT.
- **Node.js** (solo en los paquetes de Windows, Mac y Linux): Copyright Node.js contributors. Licencia MIT, con componentes bajo otras
  licencias; el texto completo va en `LICENCIA-Node.txt`, junto al programa.

Texto de la licencia MIT, válido para los dos primeros:

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Página y video

- **Música de la demo**: fragmento de [«Free Music and Free Beer»](https://ccmixter.org/files/admiralbob77/38104), de Admiral Bob con SackJo22,
  [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Cambios: recorte de 8 compases, mezcla a mono, niveles igualados, sin la
  guitarra solista y con una claqueta añadida.
- **Animación del video**: usa [three.js](https://threejs.org) r128, Copyright (c) 2010-2021 three.js authors. Licencia MIT.
- La música del video se sintetiza con `herramientas/musica-video.mjs`.

## Referencias

La comunicación con la consola usa OSC, el protocolo que Behringer documenta en «X AIR Mixer Series Remote Control Protocol».
Para entenderlo mejor se consultó también el trabajo de Patrick-Gilles Maillot
([X32-Behringer](https://github.com/pmaillot/X32-Behringer), GPL v3). Aquí no se incluye código suyo.
