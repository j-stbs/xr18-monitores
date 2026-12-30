#!/bin/sh
# Publica docs/ (manual + video) en el repositorio público j-stbs/xr18-monitores-manual (GitHub Pages).
# Uso: sh herramientas/publicar-manual.sh ["mensaje del commit"]
set -e
cd "$(dirname "$0")/.."
REPO=j-stbs/xr18-monitores-manual
MSG=${1:-"Actualizar el manual"}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
# Clonar no necesita permisos (es público). Para subir: con gh y la cuenta j-stbs disponibles, su token; si no, las
# credenciales normales de git. El token va por el entorno: así no sale en la lista de procesos ni queda en .git/config.
URL="https://github.com/$REPO.git"
git clone --quiet --depth 1 "$URL" "$TMP/manual"
rsync -a --delete --exclude .git docs/ "$TMP/manual/"
cd "$TMP/manual"
git add -A
if git diff --cached --quiet; then echo "El manual ya está al día."; exit 0; fi
# Repositorio público: dirección "noreply" de GitHub, para no publicar el email personal.
git -c user.name="j-stbs" -c user.email="253801096+j-stbs@users.noreply.github.com" commit --quiet -m "$MSG"
if command -v gh >/dev/null 2>&1 && GH_TOKEN=$(gh auth token -u j-stbs 2>/dev/null); then
  export GH_TOKEN
  git -c credential.helper= -c credential.helper='!f() { echo username=j-stbs; echo "password=$GH_TOKEN"; }; f' push --quiet origin HEAD:main
else
  git push --quiet origin HEAD:main
fi
echo "Publicado: https://j-stbs.github.io/xr18-monitores-manual/"
