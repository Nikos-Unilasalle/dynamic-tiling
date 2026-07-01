# Dynamic Tiling

Extension GNOME Shell de **pavage dynamique de fenêtres façon [Hyprland](https://hyprland.org/)** (layout *dwindle*), **activable/désactivable** à la volée depuis un menu dans la barre du haut.

À chaque ouverture ou fermeture de fenêtre, l'espace de l'écran est redécoupé automatiquement — sans avoir à déplacer les fenêtres à la main.

![GNOME Shell 50](https://img.shields.io/badge/GNOME%20Shell-48%20%7C%2049%20%7C%2050-blue)
![Wayland](https://img.shields.io/badge/Session-Wayland%20%26%20X11-green)

## Fonctionnalités

- **Pavage dwindle** : découpe récursive de l'espace en alternant horizontal/vertical selon la forme du rectangle (comme le layout par défaut d'Hyprland).
- **Redimensionnement à la souris** : glissez le bord d'une fenêtre pavée pour ajuster le ratio du split — la proportion est mémorisée.
- **Focus au survol** : option pour activer le focus-suit-la-souris (mode `sloppy` de GNOME) tant que l'extension est active ; le réglage d'origine est restauré à la désactivation.
- **Raccourcis lance-applications** : définissez vos propres raccourcis clavier globaux pour lancer des commandes (façon Hyprland `bind = SUPER, Return, exec, …`), via un onglet dédié dans les préférences.
- **Multi-écran et multi-bureau** : chaque moniteur et chaque espace de travail est pavé indépendamment.
- **Interrupteur dans la barre du haut** : active/désactive le pavage instantanément, sans recharger la session.
- **Gaps configurables** : espace intérieur (entre les fenêtres) et extérieur (avec les bords de l'écran).
- **Respecte les fenêtres flottantes** : dialogues, fenêtres transitoires, plein écran et fenêtres épinglées sur tous les bureaux ne sont pas pavés.

## Prérequis

- GNOME Shell **48, 49 ou 50**
- Session **Wayland** ou **X11**

## Installation

### Depuis les sources

```bash
git clone https://github.com/Nikos-Unilasalle/dynamic-tiling.git
cd dynamic-tiling
./install.sh
```

Le script copie les fichiers vers
`~/.local/share/gnome-shell/extensions/dynamic-tiling@habanita.gmail.com/`
et compile le schéma GSettings.

### Activation

> **Sur Wayland**, GNOME Shell ne peut pas charger une nouvelle extension à chaud :
> il faut **se déconnecter puis se reconnecter** (sur X11 : `Alt+F2`, taper `r`, Entrée).

Ensuite :

```bash
gnome-extensions enable dynamic-tiling@habanita.gmail.com
```

Une icône en forme de grille apparaît dans la barre du haut.

## Utilisation

Cliquez sur l'icône de grille dans la barre du haut :

| Entrée du menu | Effet |
|---|---|
| **Tiling dynamique** | Active / désactive le pavage |
| **Réorganiser maintenant** | Force un re-pavage immédiat |
| **Préférences…** | Ouvre les réglages (gaps) |

## Architecture

| Fichier | Rôle |
|---|---|
| `metadata.json` | Manifeste de l'extension |
| `extension.js` | Point d'entrée : indicateur de la barre du haut et menu |
| `tiling.js` | Moteur de pavage : suivi des fenêtres + calcul du layout dwindle |
| `prefs.js` | Fenêtre de préférences (libadwaita), onglets *Général* et *Raccourcis* |
| `schemas/` | Schéma GSettings (`enabled`, `inner-gap`, `outer-gap`, `mouse-resize`, `focus-follows-mouse`, `app-launchers`) |

### Le moteur en bref

`tiling.js` maintient une liste ordonnée des fenêtres (la plus récente en tête).
À chaque événement structurel (ouverture, fermeture, changement de bureau/moniteur,
fin de manipulation), il filtre les fenêtres « pavables » par moniteur et par espace
de travail, puis appelle `computeDwindle()` qui découpe récursivement la zone de
travail en deux à chaque fenêtre, en coupant dans le sens le plus long. Chaque
coupe porte un **ratio** (0,5 par défaut) ; glisser le bord d'une fenêtre met à
jour le ratio du split correspondant, ce qui rend le pavage redimensionnable. Les
rectangles obtenus sont appliqués via `Meta.Window.move_resize_frame()`.

Les raccourcis lance-applications sont enregistrés dynamiquement via
`global.display.grab_accelerator()` (pas de clé de schéma fixe par raccourci),
ce qui autorise un nombre arbitraire de raccourcis stockés en JSON dans la clé
`app-launchers`.

## Limitations connues

- Les ratios de découpe sont indexés par position dans l'arbre (pas un vrai arbre
  BSP persistant) : ouvrir/fermer une fenêtre peut décaler à quel split s'applique
  un ratio mémorisé.
- Les ratios ne sont pas conservés entre deux sessions.

## Feuille de route

- [ ] Raccourcis clavier de gestion (focus `Super+H/J/K/L`, déplacement, swap)
- [ ] Vrai arbre BSP persistant (ratios attachés aux nœuds)
- [ ] Swap de fenêtres par glisser-déposer
- [ ] Choix du layout (dwindle / master-stack)

## Développement

```bash
# Recompiler le schéma après modification
glib-compile-schemas schemas/

# Suivre les logs de l'extension
journalctl --user -f -o cat /usr/bin/gnome-shell | grep -i dynamic-tiling
```

## Licence

[MIT](LICENSE)
