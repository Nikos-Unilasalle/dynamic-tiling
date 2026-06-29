import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Gdk from 'gi://Gdk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

// Touches qui sont des modificateurs seuls : on ne capture pas un raccourci
// tant qu'une "vraie" touche n'est pas pressee.
const MODIFIER_KEYVALS = new Set([
    Gdk.KEY_Control_L, Gdk.KEY_Control_R, Gdk.KEY_Shift_L, Gdk.KEY_Shift_R,
    Gdk.KEY_Alt_L, Gdk.KEY_Alt_R, Gdk.KEY_Meta_L, Gdk.KEY_Meta_R,
    Gdk.KEY_Super_L, Gdk.KEY_Super_R, Gdk.KEY_Hyper_L, Gdk.KEY_Hyper_R,
    Gdk.KEY_ISO_Level3_Shift, Gdk.KEY_Caps_Lock, Gdk.KEY_Num_Lock,
]);

export default class DynamicTilingPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        this._fillGeneralPage(window, settings);
        this._fillShortcutsPage(window, settings);
    }

    _fillGeneralPage(window, settings) {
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

        const enabledRow = new Adw.SwitchRow({
            title: 'Tiling dynamique',
            subtitle: 'Pave automatiquement les fenetres.',
        });
        group.add(enabledRow);
        settings.bind('enabled', enabledRow, 'active', Gio.SettingsBindFlags.DEFAULT);

        const innerRow = new Adw.SpinRow({
            title: 'Espace interieur (px)',
            subtitle: 'Entre les fenetres.',
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 200, step_increment: 1 }),
        });
        group.add(innerRow);
        settings.bind('inner-gap', innerRow, 'value', 0);

        const outerRow = new Adw.SpinRow({
            title: 'Espace exterieur (px)',
            subtitle: 'Entre les fenetres et le bord de l\'ecran.',
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 200, step_increment: 1 }),
        });
        group.add(outerRow);
        settings.bind('outer-gap', outerRow, 'value', 0);

        const behaviorGroup = new Adw.PreferencesGroup({
            title: 'Comportement',
        });
        page.add(behaviorGroup);

        const resizeRow = new Adw.SwitchRow({
            title: 'Redimensionnement a la souris',
            subtitle: 'Glissez le bord d\'une fenetre pour ajuster le ratio du split.',
        });
        behaviorGroup.add(resizeRow);
        settings.bind('mouse-resize', resizeRow, 'active', Gio.SettingsBindFlags.DEFAULT);

        const focusRow = new Adw.SwitchRow({
            title: 'Focus au survol de la souris',
            subtitle: 'Active le mode \'sloppy\' de GNOME tant que l\'extension est active.',
        });
        behaviorGroup.add(focusRow);
        settings.bind('focus-follows-mouse', focusRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    }

    _fillShortcutsPage(window, settings) {
        const page = new Adw.PreferencesPage({
            title: 'Raccourcis',
            icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic',
        });
        window.add(page);

        const group = new Adw.PreferencesGroup({
            title: 'Lance-applications',
            description: 'Raccourcis clavier globaux qui lancent une commande (facon Hyprland : bind = SUPER, Return, exec, …).',
        });
        page.add(group);

        const addButton = new Gtk.Button({
            icon_name: 'list-add-symbolic',
            valign: Gtk.Align.CENTER,
            tooltip_text: 'Ajouter un raccourci',
        });
        addButton.add_css_class('flat');
        group.set_header_suffix(addButton);

        // Etat local synchronise avec la cle JSON.
        const state = { launchers: this._loadLaunchers(settings), rows: [] };

        const save = () => {
            settings.set_string('app-launchers', JSON.stringify(state.launchers));
        };

        const rebuild = () => {
            for (const row of state.rows)
                group.remove(row);
            state.rows = [];

            if (state.launchers.length === 0) {
                const empty = new Adw.ActionRow({
                    title: 'Aucun raccourci',
                    subtitle: 'Cliquez sur + pour en ajouter un.',
                });
                group.add(empty);
                state.rows.push(empty);
                return;
            }

            state.launchers.forEach((launcher, index) => {
                const row = this._buildLauncherRow(window, launcher, {
                    onChanged: () => save(),
                    onShortcut: (accel) => {
                        launcher.accelerator = accel;
                        save();
                        rebuild();
                    },
                    onDelete: () => {
                        state.launchers.splice(index, 1);
                        save();
                        rebuild();
                    },
                });
                group.add(row);
                state.rows.push(row);
            });
        };

        addButton.connect('clicked', () => {
            state.launchers.push({ name: '', accelerator: '', command: '' });
            save();
            rebuild();
        });

        rebuild();
    }

    _loadLaunchers(settings) {
        try {
            const list = JSON.parse(settings.get_string('app-launchers'));
            return Array.isArray(list) ? list : [];
        } catch (_e) {
            return [];
        }
    }

    _buildLauncherRow(window, launcher, { onChanged, onShortcut, onDelete }) {
        const row = new Adw.ExpanderRow({
            title: launcher.name || 'Sans nom',
            subtitle: launcher.accelerator || 'Aucun raccourci',
        });

        const nameRow = new Adw.EntryRow({ title: 'Nom' });
        nameRow.set_text(launcher.name || '');
        nameRow.connect('changed', () => {
            launcher.name = nameRow.get_text();
            row.set_title(launcher.name || 'Sans nom');
            onChanged();
        });
        row.add_row(nameRow);

        const cmdRow = new Adw.EntryRow({ title: 'Commande' });
        cmdRow.set_text(launcher.command || '');
        cmdRow.connect('changed', () => {
            launcher.command = cmdRow.get_text();
            onChanged();
        });
        row.add_row(cmdRow);

        const shortcutRow = new Adw.ActionRow({ title: 'Raccourci' });
        const shortcutLabel = new Gtk.ShortcutLabel({
            accelerator: launcher.accelerator || '',
            disabled_text: 'Aucun',
            valign: Gtk.Align.CENTER,
        });
        const setButton = new Gtk.Button({
            label: 'Definir…',
            valign: Gtk.Align.CENTER,
        });
        setButton.connect('clicked', () =>
            this._captureShortcut(window, (accel) => onShortcut(accel)));
        shortcutRow.add_suffix(shortcutLabel);
        shortcutRow.add_suffix(setButton);
        row.add_row(shortcutRow);

        const deleteRow = new Adw.ActionRow({ title: 'Supprimer ce raccourci' });
        const deleteButton = new Gtk.Button({
            icon_name: 'user-trash-symbolic',
            valign: Gtk.Align.CENTER,
        });
        deleteButton.add_css_class('destructive-action');
        deleteButton.connect('clicked', () => onDelete());
        deleteRow.add_suffix(deleteButton);
        row.add_row(deleteRow);

        return row;
    }

    // Ouvre une petite fenetre modale qui capture la prochaine combinaison.
    _captureShortcut(parent, onCapture) {
        const dialog = new Adw.Window({
            modal: true,
            transient_for: parent,
            default_width: 400,
            default_height: 180,
            title: 'Nouveau raccourci',
        });

        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 12,
            valign: Gtk.Align.CENTER,
            margin_top: 24, margin_bottom: 24, margin_start: 24, margin_end: 24,
        });
        box.append(new Gtk.Label({
            label: 'Appuyez sur la combinaison souhaitee.\nRetour arriere pour effacer, Echap pour annuler.',
            justify: Gtk.Justification.CENTER,
        }));
        dialog.set_content(box);

        const controller = new Gtk.EventControllerKey();
        controller.connect('key-pressed', (_c, keyval, keycode, modstate) => {
            let mask = modstate & Gtk.accelerator_get_default_mod_mask();
            mask &= ~Gdk.ModifierType.LOCK_MASK;

            if (keyval === Gdk.KEY_Escape && mask === 0) {
                dialog.close();
                return Gdk.EVENT_STOP;
            }
            if (keyval === Gdk.KEY_BackSpace && mask === 0) {
                onCapture('');
                dialog.close();
                return Gdk.EVENT_STOP;
            }
            if (MODIFIER_KEYVALS.has(keyval))
                return Gdk.EVENT_STOP;

            const accel = Gtk.accelerator_name_with_keycode(null, keyval, keycode, mask);
            if (accel) {
                onCapture(accel);
                dialog.close();
            }
            return Gdk.EVENT_STOP;
        });
        dialog.add_controller(controller);
        dialog.present();
    }
}
