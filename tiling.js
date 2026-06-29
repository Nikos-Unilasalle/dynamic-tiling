import Meta from 'gi://Meta';
import GLib from 'gi://GLib';

// Calcule un layout "dwindle" (facon Hyprland) : on coupe recursivement
// l'espace en deux, en alternant selon le rectangle le plus large/haut.
// Retourne un tableau de rectangles {x, y, width, height}, un par fenetre.
function computeDwindle(rect, count, gap) {
    const out = [];
    let cur = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };

    for (let i = 0; i < count; i++) {
        if (i === count - 1) {
            out.push({ x: cur.x, y: cur.y, width: cur.width, height: cur.height });
            break;
        }

        let a, b;
        if (cur.width >= cur.height) {
            const half = Math.round((cur.width - gap) / 2);
            a = { x: cur.x, y: cur.y, width: half, height: cur.height };
            b = { x: cur.x + half + gap, y: cur.y, width: cur.width - half - gap, height: cur.height };
        } else {
            const half = Math.round((cur.height - gap) / 2);
            a = { x: cur.x, y: cur.y, width: cur.width, height: half };
            b = { x: cur.x, y: cur.y + half + gap, width: cur.width, height: cur.height - half - gap };
        }
        out.push(a);
        cur = b;
    }
    return out;
}

export class TilingManager {
    constructor(settings) {
        this._settings = settings;
        this._enabled = false;

        // Ordre des fenetres (la plus recente en tete -> elle prend la grande moitie).
        this._order = [];
        // Signaux globaux : [ {obj, id} ]
        this._globalSignals = [];
        // Signaux par fenetre : Map<Meta.Window, number[]>
        this._winSignals = new Map();
        this._retileSource = 0;
    }

    // ----- cycle de vie -----

    enable() {
        const display = global.display;

        this._connectGlobal(display, 'window-created', (_d, win) => this._onWindowCreated(win));
        this._connectGlobal(global.workspace_manager, 'active-workspace-changed', () => this._queueRetile());
        this._connectGlobal(display, 'grab-op-end', () => this._queueRetile());

        // On enregistre les fenetres deja ouvertes.
        for (const actor of global.get_window_actors()) {
            const win = actor.meta_window;
            if (win)
                this._trackWindow(win);
        }

        this._enabled = true;
        this._queueRetile();
    }

    disable() {
        this._enabled = false;

        if (this._retileSource) {
            GLib.source_remove(this._retileSource);
            this._retileSource = 0;
        }

        for (const { obj, id } of this._globalSignals)
            obj.disconnect(id);
        this._globalSignals = [];

        for (const [win, ids] of this._winSignals) {
            for (const id of ids)
                win.disconnect(id);
        }
        this._winSignals.clear();
        this._order = [];
    }

    setActive(active) {
        if (active === this._enabled)
            return;
        if (active)
            this.enable();
        else
            this.disable();
    }

    // ----- suivi des fenetres -----

    _onWindowCreated(win) {
        this._trackWindow(win);
        // On laisse le temps a la fenetre de recevoir sa geometrie / son moniteur.
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
            this._queueRetile();
            return GLib.SOURCE_REMOVE;
        });
    }

    _trackWindow(win) {
        if (this._winSignals.has(win))
            return;

        if (this._isTileable(win) && !this._order.includes(win))
            this._order.unshift(win); // la plus recente en tete

        const ids = [
            win.connect('unmanaged', () => this._onWindowRemoved(win)),
            win.connect('notify::minimized', () => this._queueRetile()),
            win.connect('workspace-changed', () => this._queueRetile()),
        ];
        this._winSignals.set(win, ids);
    }

    _onWindowRemoved(win) {
        const ids = this._winSignals.get(win);
        if (ids) {
            for (const id of ids)
                win.disconnect(id);
            this._winSignals.delete(win);
        }
        const idx = this._order.indexOf(win);
        if (idx !== -1)
            this._order.splice(idx, 1);
        this._queueRetile();
    }

    _isTileable(win) {
        if (!win)
            return false;
        if (win.window_type !== Meta.WindowType.NORMAL)
            return false;
        if (win.is_skip_taskbar())
            return false;
        if (win.get_transient_for() !== null)
            return false;
        if (win.is_on_all_workspaces())
            return false;
        if (win.minimized)
            return false;
        if (win.is_fullscreen())
            return false;
        if (!win.allows_resize() || !win.allows_move())
            return false;
        return true;
    }

    // ----- pavage -----

    _queueRetile() {
        if (!this._enabled || this._retileSource)
            return;
        this._retileSource = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._retileSource = 0;
            this._retile();
            return GLib.SOURCE_REMOVE;
        });
    }

    retileNow() {
        this._retile();
    }

    _retile() {
        if (!this._enabled)
            return;

        const ws = global.workspace_manager.get_active_workspace();
        const nMonitors = global.display.get_n_monitors();
        const innerGap = this._settings.get_int('inner-gap');
        const outerGap = this._settings.get_int('outer-gap');

        for (let m = 0; m < nMonitors; m++) {
            const wins = this._order.filter(w =>
                this._isTileable(w) &&
                w.get_workspace() === ws &&
                w.get_monitor() === m);

            if (wins.length === 0)
                continue;

            const area = ws.get_work_area_for_monitor(m);
            const rect = {
                x: area.x + outerGap,
                y: area.y + outerGap,
                width: area.width - 2 * outerGap,
                height: area.height - 2 * outerGap,
            };

            const layout = computeDwindle(rect, wins.length, innerGap);
            for (let i = 0; i < wins.length; i++) {
                const win = wins[i];
                const r = layout[i];
                if (win.get_maximized())
                    win.unmaximize(Meta.MaximizeFlags.BOTH);
                win.move_resize_frame(false, r.x, r.y, r.width, r.height);
            }
        }
    }

    // ----- helpers -----

    _connectGlobal(obj, signal, cb) {
        const id = obj.connect(signal, cb);
        this._globalSignals.push({ obj, id });
    }
}
