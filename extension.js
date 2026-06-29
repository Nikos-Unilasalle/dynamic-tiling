import GObject from 'gi://GObject';
import St from 'gi://St';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { TilingManager } from './tiling.js';

const TilingIndicator = GObject.registerClass(
class TilingIndicator extends PanelMenu.Button {
    _init(settings, manager) {
        super._init(0.0, 'Dynamic Tiling');

        this._settings = settings;
        this._manager = manager;

        this._icon = new St.Icon({
            icon_name: 'view-grid-symbolic',
            style_class: 'system-status-icon',
        });
        this.add_child(this._icon);

        // Interrupteur principal : active / desactive le tiling.
        this._toggle = new PopupMenu.PopupSwitchMenuItem(
            'Tiling dynamique',
            this._settings.get_boolean('enabled'));
        this._toggle.connect('toggled', (_item, state) => {
            this._settings.set_boolean('enabled', state);
        });
        this.menu.addMenuItem(this._toggle);

        // Reorganiser manuellement.
        const retileItem = new PopupMenu.PopupMenuItem('Reorganiser maintenant');
        retileItem.connect('activate', () => this._manager.retileNow());
        this.menu.addMenuItem(retileItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // Acces aux preferences.
        const prefsItem = new PopupMenu.PopupMenuItem('Preferences...');
        prefsItem.connect('activate', () => this._onPrefs());
        this.menu.addMenuItem(prefsItem);

        this._settingsChangedId = this._settings.connect('changed::enabled', () => {
            this._toggle.setToggleState(this._settings.get_boolean('enabled'));
            this._updateIcon();
        });

        this._updateIcon();
    }

    _onPrefs() {
        const ext = Extension.lookupByURL(import.meta.url);
        ext?.openPreferences();
    }

    _updateIcon() {
        const on = this._settings.get_boolean('enabled');
        this._icon.icon_name = on ? 'view-grid-symbolic' : 'view-grid-symbolic';
        this.opacity = on ? 255 : 130;
    }

    destroy() {
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        super.destroy();
    }
});

export default class DynamicTilingExtension extends Extension {
    enable() {
        this._settings = this.getSettings();

        this._manager = new TilingManager(this._settings);
        if (this._settings.get_boolean('enabled'))
            this._manager.enable();

        this._indicator = new TilingIndicator(this._settings, this._manager);
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        // Activer/desactiver le moteur quand l'interrupteur change.
        this._enabledChangedId = this._settings.connect('changed::enabled', () => {
            this._manager.setActive(this._settings.get_boolean('enabled'));
        });

        // Re-paver immediatement quand un gap change.
        this._gapChangedId = this._settings.connect('changed::inner-gap', () => this._manager.retileNow());
        this._gapChangedId2 = this._settings.connect('changed::outer-gap', () => this._manager.retileNow());

        // --- Focus au survol de la souris ---
        this._wmPrefs = new Gio.Settings({ schema_id: 'org.gnome.desktop.wm.preferences' });
        this._savedFocusMode = null;
        this._applyFocusMode();
        this._focusChangedId = this._settings.connect('changed::focus-follows-mouse',
            () => this._applyFocusMode());

        // --- Raccourcis lance-applications ---
        this._grabbers = new Map();
        this._accelActivatedId = global.display.connect('accelerator-activated',
            (_display, action) => {
                const cmd = this._grabbers.get(action);
                if (cmd)
                    this._launch(cmd);
            });
        this._registerLaunchers();
        this._launchersChangedId = this._settings.connect('changed::app-launchers',
            () => this._registerLaunchers());
    }

    disable() {
        if (this._enabledChangedId)
            this._settings.disconnect(this._enabledChangedId);
        if (this._gapChangedId)
            this._settings.disconnect(this._gapChangedId);
        if (this._gapChangedId2)
            this._settings.disconnect(this._gapChangedId2);
        if (this._focusChangedId)
            this._settings.disconnect(this._focusChangedId);
        if (this._launchersChangedId)
            this._settings.disconnect(this._launchersChangedId);
        this._enabledChangedId = this._gapChangedId = this._gapChangedId2 =
            this._focusChangedId = this._launchersChangedId = 0;

        // Liberer les raccourcis et restaurer le focus-mode.
        this._ungrabLaunchers();
        if (this._accelActivatedId) {
            global.display.disconnect(this._accelActivatedId);
            this._accelActivatedId = 0;
        }
        this._grabbers = null;

        this._restoreFocusMode();
        this._wmPrefs = null;

        this._indicator?.destroy();
        this._indicator = null;

        this._manager?.disable();
        this._manager = null;

        this._settings = null;
    }

    // ----- focus au survol -----

    _applyFocusMode() {
        if (this._settings.get_boolean('focus-follows-mouse')) {
            if (this._savedFocusMode === null)
                this._savedFocusMode = this._wmPrefs.get_string('focus-mode');
            this._wmPrefs.set_string('focus-mode', 'sloppy');
        } else {
            this._restoreFocusMode();
        }
    }

    _restoreFocusMode() {
        if (this._savedFocusMode !== null) {
            this._wmPrefs?.set_string('focus-mode', this._savedFocusMode);
            this._savedFocusMode = null;
        }
    }

    // ----- raccourcis lance-applications -----

    _registerLaunchers() {
        this._ungrabLaunchers();

        let list;
        try {
            list = JSON.parse(this._settings.get_string('app-launchers'));
        } catch (e) {
            logError(e, 'Dynamic Tiling: app-launchers JSON invalide');
            return;
        }
        if (!Array.isArray(list))
            return;

        for (const entry of list) {
            const accel = entry?.accelerator;
            const command = entry?.command;
            if (!accel || !command)
                continue;

            const action = global.display.grab_accelerator(accel, Meta.KeyBindingFlags.NONE);
            if (action === Meta.KeyBindingAction.NONE) {
                log(`Dynamic Tiling: impossible de capturer le raccourci "${accel}"`);
                continue;
            }
            const name = Meta.external_binding_name_for_action(action);
            Main.wm.allowKeybinding(name, Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW);
            this._grabbers.set(action, command);
        }
    }

    _ungrabLaunchers() {
        if (!this._grabbers)
            return;
        for (const action of this._grabbers.keys())
            global.display.ungrab_accelerator(action);
        this._grabbers.clear();
    }

    _launch(command) {
        try {
            Gio.Subprocess.new(['/bin/sh', '-c', command], Gio.SubprocessFlags.NONE);
        } catch (e) {
            logError(e, `Dynamic Tiling: echec du lancement de "${command}"`);
        }
    }
}
