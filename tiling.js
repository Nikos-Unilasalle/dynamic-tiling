import Meta from 'gi://Meta';
import GLib from 'gi://GLib';

// Log de diagnostic (journald). A repasser a false avant de commiter.
const DEBUG = true;
function dlog(msg) {
    if (DEBUG)
        log(`[dynamic-tiling] ${msg}`);
}

// Ratio mini/maxi d'un split, pour eviter qu'une fenetre disparaisse.
const MIN_RATIO = 0.05;
const MAX_RATIO = 0.95;
// Tolerance (px) pour faire correspondre un bord deplace a la frontiere d'un split.
const EDGE_TOL = 60;
// Seuil (px) au-dela duquel on considere qu'un bord a vraiment bouge.
const MOVE_THRESHOLD = 4;

// Calcule un layout "dwindle" (facon Hyprland) : on coupe recursivement
// l'espace en deux, en alternant selon le rectangle le plus large/haut.
// `ratios[j]` est la fraction occupee par la fenetre j a chaque split (0.5 = moitie).
// Retourne { rects, splits } :
//   rects  : un rectangle {x, y, width, height} par fenetre.
//   splits : pour chaque coupe j, { axis: 'h'|'v', x, y, width, height } du
//            rectangle parent (avant decoupe) -> sert au resize a la souris.
function computeDwindle(rect, count, gap, ratios) {
    const rects = [];
    const splits = [];
    let cur = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };

    for (let i = 0; i < count; i++) {
        if (i === count - 1) {
            rects.push({ x: cur.x, y: cur.y, width: cur.width, height: cur.height });
            break;
        }

        const ratio = ratios[i] ?? 0.5;
        let a, b, axis;
        if (cur.width >= cur.height) {
            axis = 'h';
            const avail = cur.width - gap;
            const half = Math.max(1, Math.min(avail - 1, Math.round(avail * ratio)));
            a = { x: cur.x, y: cur.y, width: half, height: cur.height };
            b = { x: cur.x + half + gap, y: cur.y, width: avail - half, height: cur.height };
        } else {
            axis = 'v';
            const avail = cur.height - gap;
            const half = Math.max(1, Math.min(avail - 1, Math.round(avail * ratio)));
            a = { x: cur.x, y: cur.y, width: cur.width, height: half };
            b = { x: cur.x, y: cur.y + half + gap, width: cur.width, height: avail - half };
        }
        splits.push({ axis, x: cur.x, y: cur.y, width: cur.width, height: cur.height });
        rects.push(a);
        cur = b;
    }
    return { rects, splits };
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

        // Ratios des splits, par (workspace, moniteur). Map<string, number[]>
        this._ratios = new Map();
        // Etat du grab en cours (deplacement / redimensionnement a la souris).
        this._grab = null;
    }

    // ----- cycle de vie -----

    enable() {
        const display = global.display;

        this._connectGlobal(display, 'window-created', (_d, win) => this._onWindowCreated(win));
        this._connectGlobal(global.workspace_manager, 'active-workspace-changed', () => this._queueRetile());
        this._connectGlobal(display, 'grab-op-begin', (...args) => this._onGrabBegin(args));
        this._connectGlobal(display, 'grab-op-end', (...args) => this._onGrabEnd(args));
        // Une fenetre qui change de moniteur (ouverture/restauration sur un ecran
        // secondaire, deplacement) doit declencher un re-pavage : sinon elle reste
        // a la position que mutter lui a donnee (souvent maximisee, superposee).
        this._connectGlobal(display, 'window-entered-monitor', () => this._queueRetile());
        this._connectGlobal(display, 'window-left-monitor', () => this._queueRetile());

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

        for (const [winId, data] of this._winSignals) {
            for (const id of data.ids)
                data.win.disconnect(id);
        }
        this._winSignals.clear();
        this._order = [];
        this._ratios.clear();
        this._grab = null;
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
        if (!win || typeof win.get_id !== 'function')
            return;

        const winId = win.get_id();
        if (this._winSignals.has(winId))
            return;

        if (!this._order.some(w => w.get_id && w.get_id() === winId))
            this._order.unshift(win); // la plus recente en tete

        const ids = [
            win.connect('unmanaged', () => this._onWindowRemoved(win)),
            win.connect('notify::minimized', () => this._queueRetile()),
            win.connect('workspace-changed', () => this._queueRetile()),
            win.connect('notify::fullscreen', () => this._queueRetile()),
            // Firefox / Thunderbird restaurent leur etat "maximise" de facon
            // asynchrone, apres notre premier pavage : la fenetre se retrouve
            // maximisee par-dessus sa tuile. On re-pave quand l'appli se
            // maximise elle-meme (le retile la demaximise et la replace).
            win.connect('notify::maximized-horizontally', () => this._queueRetile()),
            win.connect('notify::maximized-vertically', () => this._queueRetile()),
        ];
        this._winSignals.set(winId, { win, ids });
    }

    _onWindowRemoved(win) {
        if (!win || typeof win.get_id !== 'function')
            return;

        const winId = win.get_id();
        const data = this._winSignals.get(winId);
        if (data) {
            for (const id of data.ids)
                data.win.disconnect(id);
            this._winSignals.delete(winId);
        }
        const idx = this._order.findIndex(w => w.get_id && w.get_id() === winId);
        if (idx !== -1)
            this._order.splice(idx, 1);
        this._queueRetile();
    }

    _isTileable(win) {
        if (!win) {
            dlog(`_isTileable false for ${win}: win is null/undefined`);
            return false;
        }
        const title = win.get_title?.() ?? 'Untitled';
        if (win.window_type !== Meta.WindowType.NORMAL) {
            dlog(`_isTileable false for "${title}": window_type is ${win.window_type} (not NORMAL)`);
            return false;
        }
        if (win.is_skip_taskbar()) {
            dlog(`_isTileable false for "${title}": is_skip_taskbar is true`);
            return false;
        }
        if (win.get_transient_for() !== null) {
            dlog(`_isTileable false for "${title}": transient_for is not null`);
            return false;
        }
        if (win.is_on_all_workspaces()) {
            dlog(`_isTileable false for "${title}": is_on_all_workspaces is true`);
            return false;
        }
        if (win.minimized) {
            dlog(`_isTileable false for "${title}": minimized is true`);
            return false;
        }
        if (win.is_fullscreen()) {
            dlog(`_isTileable false for "${title}": is_fullscreen is true`);
            return false;
        }
        const isMaximized = win.maximized_horizontally || win.maximized_vertically;
        if (!isMaximized) {
            if (!win.allows_resize()) {
                dlog(`_isTileable false for "${title}": allows_resize is false`);
                return false;
            }
            if (!win.allows_move()) {
                dlog(`_isTileable false for "${title}": allows_move is false`);
                return false;
            }
        }
        return true;
    }

    // ----- redimensionnement a la souris -----

    _onGrabBegin(args) {
        // Signature mutter : (display, window, op). On reste tolerant.
        const win = args.find(a => a instanceof Meta.Window) ?? null;
        if (win && this._isTileable(win)) {
            const winId = win.get_id ? win.get_id() : null;
            const trackedWin = this._order.find(w => w === win || (winId !== null && w.get_id && w.get_id() === winId));
            if (trackedWin) {
                const r = trackedWin.get_frame_rect();
                this._grab = { win: trackedWin, rect: { x: r.x, y: r.y, width: r.width, height: r.height } };
                return;
            }
        }
        this._grab = null;
    }

    _onGrabEnd(args) {
        const win = args.find(a => a instanceof Meta.Window) ?? null;
        const grab = this._grab;
        this._grab = null;

        if (grab && win) {
            const winId = win.get_id ? win.get_id() : null;
            if (win === grab.win || (winId !== null && grab.win.get_id && grab.win.get_id() === winId)) {
                const n = grab.win.get_frame_rect();
                const o = grab.rect;
                // On distingue resize / deplacement par la geometrie (les valeurs de
                // l'enum Meta.GrabOp ont change entre versions de GNOME : peu fiable).
                const resized = Math.abs(n.width - o.width) > MOVE_THRESHOLD ||
                                Math.abs(n.height - o.height) > MOVE_THRESHOLD;
                const moved = Math.abs(n.x - o.x) > MOVE_THRESHOLD ||
                              Math.abs(n.y - o.y) > MOVE_THRESHOLD;
                if (resized && this._settings.get_boolean('mouse-resize'))
                    this._applyResize(grab.win, o);
                else if (moved)
                    this._trySwap(grab.win);
            }
        }

        this._queueRetile();
    }

    // Deplacement a la souris : on echange `win` avec la fenetre dont la tuile
    // se trouve sous le pointeur (le pavage se charge ensuite de les re-placer).
    _trySwap(win) {
        const monitor = global.display.get_current_monitor();
        const ws = global.workspace_manager.get_active_workspace();
        const ctx = this._layoutFor(ws, monitor);
        if (!ctx || ctx.wins.length < 2)
            return;

        const ratios = this._getRatios(ctx.key, ctx.wins.length);
        const { rects } = computeDwindle(ctx.rect, ctx.wins.length, ctx.gap, ratios);
        const [px, py] = global.get_pointer();

        let target = null;
        for (let i = 0; i < ctx.wins.length; i++) {
            const w = ctx.wins[i];
            if (w === win)
                continue;
            const r = rects[i];
            if (px >= r.x && px < r.x + r.width && py >= r.y && py < r.y + r.height) {
                target = w;
                break;
            }
        }
        if (!target)
            return;

        const ia = this._order.indexOf(win);
        const ib = this._order.indexOf(target);
        if (ia !== -1 && ib !== -1) {
            [this._order[ia], this._order[ib]] = [this._order[ib], this._order[ia]];
            dlog(`swap "${win.get_title?.()}" <-> "${target.get_title?.()}"`);
        }
    }

    // A partir du nouveau cadre de `win`, retrouve quel(s) split(s) ont ete
    // deplaces et met a jour leurs ratios.
    _applyResize(win, oldRect) {
        const ws = win.get_workspace();
        const m = win.get_monitor();
        const ctx = this._layoutFor(ws, m);
        if (!ctx || ctx.wins.length < 2)
            return;

        const i = ctx.wins.indexOf(win);
        if (i === -1)
            return;

        const gap = ctx.gap;
        const ratios = this._getRatios(ctx.key, ctx.wins.length);
        const { splits } = computeDwindle(ctx.rect, ctx.wins.length, gap, ratios);

        const n = win.get_frame_rect();
        const oldEdge = {
            left: oldRect.x, right: oldRect.x + oldRect.width,
            top: oldRect.y, bottom: oldRect.y + oldRect.height,
        };
        const newEdge = {
            left: n.x, right: n.x + n.width,
            top: n.y, bottom: n.y + n.height,
        };

        let changed = false;
        for (const edge of ['left', 'right', 'top', 'bottom']) {
            if (Math.abs(newEdge[edge] - oldEdge[edge]) < MOVE_THRESHOLD)
                continue;
            const axis = (edge === 'left' || edge === 'right') ? 'h' : 'v';

            // Trouve le split de meme axe dont la frontiere (dans l'ancien
            // layout) est la plus proche du bord deplace.
            let best = -1, bestSide = 'a', bestDist = EDGE_TOL;
            for (let j = 0; j < splits.length; j++) {
                const s = splits[j];
                if (s.axis !== axis)
                    continue;
                const origin = axis === 'h' ? s.x : s.y;
                const avail = (axis === 'h' ? s.width : s.height) - gap;
                if (avail <= 0)
                    continue;
                const half = Math.round(avail * (ratios[j] ?? 0.5));
                const aEnd = origin + half;        // bord "loin" de la fenetre a
                const bStart = aEnd + gap;          // bord "proche" de la fenetre b
                const dA = Math.abs(oldEdge[edge] - aEnd);
                const dB = Math.abs(oldEdge[edge] - bStart);
                const d = Math.min(dA, dB);
                if (d < bestDist) {
                    bestDist = d;
                    best = j;
                    bestSide = dA <= dB ? 'a' : 'b';
                }
            }
            if (best === -1)
                continue;

            const s = splits[best];
            const origin = axis === 'h' ? s.x : s.y;
            const avail = (axis === 'h' ? s.width : s.height) - gap;
            let newHalf = bestSide === 'a'
                ? newEdge[edge] - origin
                : newEdge[edge] - gap - origin;
            let r = newHalf / avail;
            r = Math.max(MIN_RATIO, Math.min(MAX_RATIO, r));
            ratios[best] = r;
            changed = true;
        }

        if (changed)
            this._queueRetile();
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

    // Contexte de pavage pour un (workspace, moniteur) : fenetres concernees,
    // zone disponible, gap interieur, et la cle de stockage des ratios.
    _layoutFor(ws, m) {
        const wins = this._order.filter(w => {
            if (!this._isTileable(w))
                return false;
            const wWs = w.get_workspace();
            if (!wWs || !ws)
                return false;
            return wWs.index() === ws.index() && w.get_monitor() === m;
        });
        if (wins.length === 0)
            return null;

        const innerGap = this._settings.get_int('inner-gap');
        const outerGap = this._settings.get_int('outer-gap');
        const area = ws.get_work_area_for_monitor(m);
        const rect = {
            x: area.x + outerGap,
            y: area.y + outerGap,
            width: area.width - 2 * outerGap,
            height: area.height - 2 * outerGap,
        };
        return { wins, rect, gap: innerGap, key: `${ws.index()}:${m}` };
    }

    _retile() {
        if (!this._enabled)
            return;

        const ws = global.workspace_manager.get_active_workspace();
        const nMonitors = global.display.get_n_monitors();

        if (DEBUG) {
            dlog(`_retile ws=${ws.index()} nMon=${nMonitors} primary=${global.display.get_primary_monitor()}`);
            dlog('order: ' + this._order.map(w =>
                `"${w.get_title?.()}"@m${w.get_monitor()}/ws${w.get_workspace()?.index()}/tileable=${this._isTileable(w)}`).join(' | '));
        }

        for (let m = 0; m < nMonitors; m++) {
            const ctx = this._layoutFor(ws, m);
            if (!ctx) {
                dlog(`  m=${m}: aucune fenetre pavable`);
                continue;
            }
            dlog(`  m=${m}: ${ctx.wins.length} fenetre(s), zone ${ctx.rect.x},${ctx.rect.y} ${ctx.rect.width}x${ctx.rect.height}`);

            const ratios = this._getRatios(ctx.key, ctx.wins.length);
            const { rects } = computeDwindle(ctx.rect, ctx.wins.length, ctx.gap, ratios);
            for (let i = 0; i < ctx.wins.length; i++) {
                const win = ctx.wins[i];
                const r = rects[i];
                if (win.maximized_horizontally || win.maximized_vertically) {
                    if (typeof win.unmaximize === 'function') {
                        try {
                            win.unmaximize();
                        } catch (e) {
                            try {
                                win.unmaximize(Meta.MaximizeFlags.BOTH);
                            } catch (e2) {
                                dlog(`unmaximize failed: ${e2}`);
                            }
                        }
                    }
                }
                win.move_resize_frame(false, r.x, r.y, r.width, r.height);
            }
        }
    }

    // ----- helpers -----

    // Retourne (en le creant au besoin) le tableau de ratios pour `key`,
    // complete a la longueur voulue avec des splits 50/50.
    _getRatios(key, count) {
        let arr = this._ratios.get(key);
        if (!arr) {
            arr = [];
            this._ratios.set(key, arr);
        }
        while (arr.length < count - 1)
            arr.push(0.5);
        return arr;
    }

    _connectGlobal(obj, signal, cb) {
        const id = obj.connect(signal, cb);
        this._globalSignals.push({ obj, id });
    }
}
