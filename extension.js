import GObject from 'gi://GObject';
import St from 'gi://St';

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
    }

    disable() {
        if (this._enabledChangedId)
            this._settings.disconnect(this._enabledChangedId);
        if (this._gapChangedId)
            this._settings.disconnect(this._gapChangedId);
        if (this._gapChangedId2)
            this._settings.disconnect(this._gapChangedId2);
        this._enabledChangedId = this._gapChangedId = this._gapChangedId2 = 0;

        this._indicator?.destroy();
        this._indicator = null;

        this._manager?.disable();
        this._manager = null;

        this._settings = null;
    }
}
