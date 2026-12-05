import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const METRIC_KEYS = [
    'dot-size',
    'dot-gap',
    'right-margin',
    'top-margin',
    'mask-width',
    'mask-height',
    'input-height',
    'corner-radius',
    'mask-inset',
    'resize-extra-width',
    'resize-extra-right',
];

function addSpinRow(group, settings, key, title, subtitle, lower, upper) {
    const row = new Adw.SpinRow({
        title,
        subtitle,
        adjustment: new Gtk.Adjustment({
            lower,
            upper,
            step_increment: 1,
            page_increment: 5,
            value: settings.get_int(key),
        }),
    });

    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    group.add(row);
    return row;
}

export default class QQWhiteSurLightsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: '外观',
            icon_name: 'preferences-desktop-theme-symbolic',
        });
        window.add(page);

        const positionGroup = new Adw.PreferencesGroup({
            title: '位置与尺寸',
            description: '如果圆点没有正好盖住 QQ 的按钮，请微调这些数值。',
        });
        page.add(positionGroup);

        addSpinRow(positionGroup, settings, 'dot-size',
            '圆点直径', '单位：逻辑像素', 8, 32);
        addSpinRow(positionGroup, settings, 'dot-gap',
            '圆点间距', '单位：逻辑像素', 0, 20);
        addSpinRow(positionGroup, settings, 'right-margin',
            '右侧边距', '关闭按钮到窗口右边缘的距离', 0, 120);
        addSpinRow(positionGroup, settings, 'top-margin',
            '顶部边距', '圆点到窗口顶部的距离', 0, 80);

        const maskGroup = new Adw.PreferencesGroup({
            title: '原生按钮遮罩',
            description: '遮罩用标题栏底色盖住 QQ 自己的窗口按钮。默认宽度 150 会连窄栏/经典模式切换一起盖住；想保留窄栏切换可调到 108 左右。',
        });
        page.add(maskGroup);

        addSpinRow(maskGroup, settings, 'mask-width',
            '遮罩宽度', '默认 150 覆盖全部原生按钮；调到 108 左右可保留窄栏/经典模式切换', 60, 220);
        addSpinRow(maskGroup, settings, 'mask-height',
            '遮罩高度', '覆盖原生按钮所需的高度', 20, 60);
        addSpinRow(maskGroup, settings, 'input-height',
            '输入层高度', '透明输入层的 hover 拦截高度；原按钮热区较大时可增大', 20, 80);
        addSpinRow(maskGroup, settings, 'corner-radius',
            '遮罩圆角', '和 Rounded Window Corners Reborn 的圆角半径保持一致，默认 12', 0, 30);
        addSpinRow(maskGroup, settings, 'mask-inset',
            '遮罩边缘内缩', '避免盖住 Rounded Window Corners 的 1px 边框，默认 1', 0, 8);
        addSpinRow(maskGroup, settings, 'resize-extra-width',
            '缩放时向左扩展', '左右拖动缩放时额外盖住左侧区域，缓解原生按钮闪现；0 表示关闭', 0, 800);
        addSpinRow(maskGroup, settings, 'resize-extra-right',
            '缩放时向右扩展', '向右扩展会画出窗口边缘，通常保持 0', 0, 200);

        const windowGroup = new Adw.PreferencesGroup({
            title: '窗口匹配',
            description: '只对匹配的窗口生效，多个类名用英文逗号分隔。',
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

        const resetRow = new Adw.ActionRow({
            title: '恢复默认值',
            subtitle: '将位置、尺寸和窗口类名恢复到初始状态。',
            activatable: false,
        });
        const resetButton = new Gtk.Button({
            label: '重置',
            valign: Gtk.Align.CENTER,
        });
        resetButton.connect('clicked', () => {
            for (const key of [...METRIC_KEYS, 'window-classes'])
                settings.reset(key);
        });
        resetRow.add_suffix(resetButton);
        aboutGroup.add(resetRow);
    }
}
