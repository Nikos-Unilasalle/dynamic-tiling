#!/usr/bin/env bash
# Installe l'extension Dynamic Tiling dans le dossier utilisateur de GNOME Shell.
set -euo pipefail

UUID="dynamic-tiling@habanita.gmail.com"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"

echo "Installation de ${UUID}"
echo "  source : ${SRC_DIR}"
echo "  cible  : ${DEST_DIR}"

mkdir -p "${DEST_DIR}/schemas"
cp "${SRC_DIR}/metadata.json" \
   "${SRC_DIR}/extension.js" \
   "${SRC_DIR}/tiling.js" \
   "${SRC_DIR}/prefs.js" \
   "${DEST_DIR}/"
cp "${SRC_DIR}/schemas/"*.gschema.xml "${DEST_DIR}/schemas/"

echo "Compilation du schéma GSettings..."
glib-compile-schemas "${DEST_DIR}/schemas/"

echo
echo "Installé."
echo "  - Sur X11  : Alt+F2, taper 'r', Entrée, puis :"
echo "  - Sur Wayland : déconnectez-vous puis reconnectez-vous, puis :"
echo
echo "      gnome-extensions enable ${UUID}"
