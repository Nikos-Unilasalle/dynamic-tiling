# Dynamic Tiling

GNOME Shell extension for **dynamic window tiling in the style of [Hyprland](https://hyprland.org/)** (layout *dwindle*), **enable/disable** on the fly from a menu in the top bar.

At each window opening or closing, screen space is automatically partitioned — without having to manually move windows.

![GNOME Shell 50](https://img.shields.io/badge/GNOME%20Shell-48%20%7C%2049%20%7C%2050-blue)
![Wayland](https://img.shields.io/badge/Session-Wayland%20%26%20X11-green)

## Features

- **Dwindle tiling**: recursive partitioning of space by alternating horizontal/vertical splits according to the shape of the rectangle (like the default layout of Hyprland).
- **Mouse resizing**: drag the edge of a tiled window to adjust the split ratio — the proportion is memorized.
- **Focus on hover**: option to enable focus-follows-mouse (GNOME's `sloppy` mode) as long as the extension is active; the original setting is restored upon deactivation.
- **Application launcher shortcuts**: define your own global keyboard shortcuts to launch commands (like Hyprland's `bind = SUPER, Return, exec, …`), via a dedicated tab in the preferences.
- **Multi-monitor and multi-workspace**: each monitor and workspace is tiled independently.
- **Top bar switch**: enable/disable tiling instantly, without reloading the session.
- **Configurable gaps**: inner gaps (between windows) and outer gaps (with screen edges).
- **Respects floating windows**: dialogs, transient windows, fullscreen, and windows pinned to all workspaces are not tiled.

## Prerequisites

- GNOME Shell **48, 49 or 50**
- **Wayland** or **X11** session

## Installation

### From source

```bash
git clone https://github.com/Nikos-Unilasalle/dynamic-tiling.git
cd dynamic-tiling
./install.sh
```

The script copies the files to
`~/.local/share/gnome-shell/extensions/dynamic-tiling@habanita.gmail.com/`
and compiles the GSettings schema.

### Activation

> **On Wayland**, GNOME Shell cannot hot-reload a new extension:
> you must **log out and log back in** (on X11: `Alt+F2`, type `r`, Enter).

Then:

```bash
gnome-extensions enable dynamic-tiling@habanita.gmail.com
```

A grid icon appears in the top bar.

## Usage

Click on the grid icon in the top bar:

| Menu Entry | Effect |
|---|---|
| **Dynamic Tiling** | Enable / disable tiling |
| **Retile Now** | Forces an immediate retile |
| **Preferences…** | Opens settings (gaps) |

## Architecture

| File | Role |
|---|---|
| `metadata.json` | Extension manifest |
| `extension.js` | Entry point: top bar indicator and menu |
| `tiling.js` | Tiling engine: window tracking + calculation of dwindle layout |
| `prefs.js` | Preferences window (libadwaita), *General* and *Shortcuts* tabs |
| `schemas/` | GSettings schema (`enabled`, `inner-gap`, `outer-gap`, `mouse-resize`, `focus-follows-mouse`, `app-launchers`) |

### Engine in brief

`tiling.js` maintains an ordered list of windows (the most recent first).
Upon every structural event (opening, closing, workspace/monitor change, end of grab/resize), it filters "tileable" windows by monitor and workspace, then calls `computeDwindle()` which recursively splits the workspace in two for each window, cutting along the longer dimension. Each split carries a **ratio** (0.5 by default); dragging the edge of a window updates the ratio of the corresponding split, making the tiling resizable. The obtained rectangles are applied via `Meta.Window.move_resize_frame()`.

Application launcher shortcuts are dynamically registered via `global.display.grab_accelerator()` (no fixed schema key per shortcut), allowing an arbitrary number of shortcuts stored as JSON in the `app-launchers` key.

## Known Limitations

- Split ratios are indexed by position in the tree (not a true persistent BSP tree): opening/closing a window may shift which split a memorized ratio applies to.
- Ratios are not kept between sessions.

## Roadmap

- [ ] Keyboard shortcuts for window management (focus `Super+H/J/K/L`, move, swap)
- [ ] True persistent BSP tree (ratios attached to nodes)
- [ ] Drag-and-drop window swapping
- [ ] Layout selection (dwindle / master-stack)

## Development

```bash
# Recompile the schema after modification
glib-compile-schemas schemas/

# Follow the extension logs
journalctl --user -f -o cat /usr/bin/gnome-shell | grep -i dynamic-tiling
```

## License

[MIT](LICENSE)
