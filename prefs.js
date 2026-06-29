import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class DynamicTilingPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'view-grid-symbolic',
        });
        window.add(page);

        const group = new Adw.PreferencesGroup({
            title: 'Pavage',
            description: 'Reglages du pavage dynamique facon Hyprland.',
        });
        page.add(group);

        // Activer le tiling
        const enabledRow = new Adw.SwitchRow({
            title: 'Tiling dynamique',
            subtitle: 'Pave automatiquement les fenetres.',
        });
        group.add(enabledRow);
        settings.bind('enabled', enabledRow, 'active', Gio.SettingsBindFlags.DEFAULT);

        // Gap interieur
        const innerRow = new Adw.SpinRow({
            title: 'Espace interieur (px)',
            subtitle: 'Entre les fenetres.',
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 200, step_increment: 1 }),
        });
        group.add(innerRow);
        settings.bind('inner-gap', innerRow, 'value', 0);

        // Gap exterieur
        const outerRow = new Adw.SpinRow({
            title: 'Espace exterieur (px)',
            subtitle: 'Entre les fenetres et le bord de l\'ecran.',
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 200, step_increment: 1 }),
        });
        group.add(outerRow);
        settings.bind('outer-gap', outerRow, 'value', 0);
    }
}
