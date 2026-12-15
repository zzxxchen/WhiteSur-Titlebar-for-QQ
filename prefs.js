import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

// GSettings changes rebuild every overlay. Wait for the user to stop typing
// instead of tearing the overlays down on every keystroke.
const COMMIT_DELAY_MS = 350;

export default class QQWhiteSurLightsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const appearancePage = new Adw.PreferencesPage({
            title: '外观',
            icon_name: 'preferences-desktop-theme-symbolic',
        });
        window.add(appearancePage);

        const positionGroup = new Adw.PreferencesGroup({
            title: '交通灯位置',
            description: '选择交通灯按钮显示在窗口左侧还是右侧，默认左侧。',
        });
        appearancePage.add(positionGroup);

        const positionRow = new Adw.ComboRow({
            title: '按钮位置',
            model: Gtk.StringList.new(['左侧', '右侧']),
        });
        positionRow.selected =
            settings.get_string('controls-position') === 'right' ? 1 : 0;
        positionRow.connect('notify::selected', () => {
            const value = positionRow.selected === 1 ? 'right' : 'left';
            if (value !== settings.get_string('controls-position'))
                settings.set_string('controls-position', value);
        });
        positionGroup.add(positionRow);

        const positionSettingsId =
            settings.connect('changed::controls-position', () => {
                const selected =
                    settings.get_string('controls-position') === 'right'
                        ? 1
                        : 0;
                if (positionRow.selected !== selected)
                    positionRow.selected = selected;
            });

        const page = new Adw.PreferencesPage({
            title: '窗口匹配',
            icon_name: 'preferences-system-windows-symbolic',
        });
        window.add(page);

        const windowGroup = new Adw.PreferencesGroup({
            title: '窗口匹配',
            description: '只对匹配的窗口生效，多个类名用英文逗号分隔。默认 QQ,linuxqq。',
        });
        page.add(windowGroup);

        const classesRow = new Adw.EntryRow({
            title: '窗口类名',
        });
        classesRow.text = settings.get_string('window-classes');

        let commitSource = 0;
        let syncing = false;

        const cancelCommit = () => {
            if (!commitSource)
                return;

            GLib.source_remove(commitSource);
            commitSource = 0;
        };

        const commit = () => {
            cancelCommit();
            const value = classesRow.text;
            if (value !== settings.get_string('window-classes'))
                settings.set_string('window-classes', value);
        };

        const scheduleCommit = () => {
            if (syncing)
                return;

            cancelCommit();
            commitSource = GLib.timeout_add(
                GLib.PRIORITY_DEFAULT, COMMIT_DELAY_MS, () => {
                    commitSource = 0;
                    commit();
                    return GLib.SOURCE_REMOVE;
                });
        };

        classesRow.connect('changed', scheduleCommit);
        const settingsId = settings.connect('changed::window-classes', () => {
            const value = settings.get_string('window-classes');
            if (classesRow.text !== value) {
                syncing = true;
                classesRow.text = value;
                syncing = false;
            }
        });

        // Flush a pending edit before the window goes away, and drop the
        // settings connection so closing preferences does not leave it alive.
        window.connect('close-request', () => {
            commit();
            return false;
        });
        window.connect('destroy', () => {
            cancelCommit();
            settings.disconnect(settingsId);
            settings.disconnect(positionSettingsId);
        });

        windowGroup.add(classesRow);

        const resetRow = new Adw.ActionRow({
            title: '恢复默认',
            subtitle: '将窗口类名改回 QQ,linuxqq。',
        });
        const resetButton = new Gtk.Button({
            label: '恢复默认',
            valign: Gtk.Align.CENTER,
        });
        resetButton.connect('clicked', () => {
            cancelCommit();
            settings.reset('window-classes');
        });
        resetRow.add_suffix(resetButton);
        windowGroup.add(resetRow);

        const aboutGroup = new Adw.PreferencesGroup({
            title: '说明',
        });
        page.add(aboutGroup);

        const noteRow = new Adw.ActionRow({
            title: '工作原理',
            subtitle: '扩展在窗口上方绘制三个可点击圆点，不修改 QQ。点击直接控制窗口。',
            activatable: false,
        });
        aboutGroup.add(noteRow);
    }
}
