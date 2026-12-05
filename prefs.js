import Adw from 'gi://Adw';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class QQWhiteSurLightsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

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
        classesRow.connect('changed', () => {
            settings.set_string('window-classes', classesRow.text);
        });
        settings.connect('changed::window-classes', () => {
            const value = settings.get_string('window-classes');
            if (classesRow.text !== value)
                classesRow.text = value;
        });
        windowGroup.add(classesRow);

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
