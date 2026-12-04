import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

const BUTTONS = [
    {styleClass: 'qq-wsl-min', action: 'minimize'},
    {styleClass: 'qq-wsl-max', action: 'maximize'},
    {styleClass: 'qq-wsl-close', action: 'close'},
];

const MASK_EFFECT_NAME = 'qq-wsl-mask';

function rgba(r, g, b) {
    return [r / 255, g / 255, b / 255, 1.0];
}

const MASK_COLORS = {
    lightMain: rgba(242, 242, 242),
    lightPanel: rgba(245, 245, 245),
    lightLogin: rgba(247, 240, 252),
    darkMain: rgba(89, 89, 89),
    darkPanel: rgba(17, 17, 17),
    darkLoginTop: rgba(35, 22, 35),
    darkLoginBottom: rgba(32, 21, 30),
};

const MaskEffect = GObject.registerClass({}, class MaskEffect extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, `
uniform float qqMaskX1;
uniform float qqMaskX2;
uniform float qqMaskY1;
uniform float qqMaskY2;
uniform vec4 qqMaskColorTop;
uniform vec4 qqMaskColorBottom;
`, `
void main() {
    vec2 uv = cogl_tex_coord0_in.xy;

    if (uv.x >= qqMaskX1 && uv.x <= qqMaskX2 &&
        uv.y >= qqMaskY1 && uv.y <= qqMaskY2) {
        float t = clamp((uv.y - qqMaskY1) /
            max(qqMaskY2 - qqMaskY1, 0.0001), 0.0, 1.0);
        cogl_color_out = mix(qqMaskColorTop, qqMaskColorBottom, t);
    }
}
`, false);
    }

    _location(name) {
        if (!this._locations)
            this._locations = {};

        if (this._locations[name] === undefined) {
            try {
                this._locations[name] = this.get_uniform_location(name);
            } catch {
                this._locations[name] = null;
            }
        }

        return this._locations[name];
    }

    _setFloat(name, count, value) {
        const location = this._location(name);
        if (location === null || location === undefined)
            return;

        try {
            this.set_uniform_float(location, count, value);
        } catch {
            // The shader may not be realized yet.
        }
    }

    updateUniforms(x1, y1, y2, top, bottom) {
        this._setFloat('qqMaskX1', 1, [x1]);
        this._setFloat('qqMaskX2', 1, [0.998]);
        this._setFloat('qqMaskY1', 1, [y1]);
        this._setFloat('qqMaskY2', 1, [y2]);
        this._setFloat('qqMaskColorTop', 4, top);
        this._setFloat('qqMaskColorBottom', 4, bottom);
        this.queue_repaint();
    }
});

class TrafficLightOverlay {
    constructor(metaWindow, settings) {
        this._metaWindow = metaWindow;
        this._settings = settings;
        this._windowActor = metaWindow.get_compositor_private();
        this._destroyed = false;
        this._overviewActive = false;
        this._connections = [];
        this._isLoginWindow = false;
        this._isPanelWindow = false;
        this._maskEffect = null;
        this._maskSurface = null;
        this._maskSurfaceSizeId = 0;
        this.onDestroyed = null;

        if (!this._windowActor)
            throw new Error('QQ window has no compositor actor');

        // Visual layer: drawn just above the QQ window.
        this._actor = new St.Widget({
            style_class: 'qq-wsl-strip',
            reactive: false,
            can_focus: false,
            x_expand: false,
            y_expand: false,
        });

        this._icons = [];
        this._buttons = BUTTONS.map(({styleClass}) => {
            const button = new St.Widget({
                style_class: `qq-wsl-button ${styleClass}`,
                reactive: false,
                can_focus: false,
                x_expand: false,
                y_expand: false,
            });

            const icon = new St.Widget({
                style_class: 'qq-wsl-icon',
                reactive: false,
                can_focus: false,
                x_expand: false,
                y_expand: false,
            });

            button.add_child(icon);
            this._actor.add_child(button);
            this._icons.push(icon);
            return button;
        });

        global.windowGroup.add_child(this._actor);

        // Input layer: shell actors in windowGroup do not reliably block the
        // native button hover/clicks, so use a transparent actor in uiGroup.
        // It is only shown while the QQ window is focused.
        this._inputActor = new St.Widget({
            style_class: 'qq-wsl-input',
            reactive: true,
            can_focus: false,
            x_expand: false,
            y_expand: false,
        });

        this._inputButtons = BUTTONS.map(({action}, index) => {
            const button = new St.Button({
                style_class: 'qq-wsl-input-button',
                reactive: true,
                can_focus: true,
                track_hover: true,
                x_expand: false,
                y_expand: false,
            });

            button.connect('notify::hover', () => this._syncHover());
            button.connect('notify::pressed', () => this._syncPressed(index));
            button.connect('clicked', () => this._activate(action));
            this._inputActor.add_child(button);
            return button;
        });

        Main.uiGroup.add_child(this._inputActor);

        this._connect(this._metaWindow, 'position-changed', () => this._syncGeometry());
        this._connect(this._metaWindow, 'size-changed', () => {
            this._updateWindowKind();
            this._syncGeometry();
            this.syncVisibility();
        });
        this._connect(this._metaWindow, 'workspace-changed', () => this.syncVisibility());
        this._connect(this._metaWindow, 'notify::minimized', () => this.syncVisibility());
        this._connect(this._metaWindow, 'notify::mapped', () => {
            this._updateWindowKind();
            this.syncVisibility();
        });
        this._connect(this._metaWindow, 'notify::title', () => this._updateWindowKind());
        this._connect(this._metaWindow, 'notify::resizeable', () => this._updateWindowKind());
        this._connect(this._metaWindow, 'notify::appears-focused', () => {
            this._syncButtonState();
            this.syncVisibility();
        });
        this._connect(this._metaWindow, 'notify::maximized-horizontally',
            () => this._syncButtonState());
        this._connect(this._metaWindow, 'notify::maximized-vertically',
            () => this._syncButtonState());
        this._connect(this._windowActor, 'notify::visible', () => this.syncVisibility());
        this._connect(this._windowActor, 'notify::size', () => this._syncGeometry());
        this._connect(this._windowActor, 'notify::position', () => this._syncGeometry());
        this._connect(this._windowActor, 'notify::first-child',
            () => this._attachMaskEffect());
        this._connect(this._windowActor, 'destroy', () => this.destroy());

        this._attachMaskEffect();
        this._updateWindowKind();
        this._updateTheme();
        this._syncButtonState();
        this.syncMetrics();
        this.syncVisibility();
        this.raise();
    }

    _connect(object, signal, callback) {
        const id = object.connect(signal, callback);
        this._connections.push([object, id]);
        return id;
    }

    _attachMaskEffect() {
        if (this._destroyed)
            return;

        const surface = this._windowActor.get_first_child();
        if (!surface || surface === this._maskSurface)
            return;

        this._removeMaskEffect();
        this._maskSurface = surface;

        try {
            this._maskEffect = new MaskEffect();
            surface.add_effect_with_name(MASK_EFFECT_NAME, this._maskEffect);
            this._maskSurfaceSizeId = surface.connect(
                'notify::size', () => this._updateMaskEffect());
            this._updateMaskEffect();
        } catch (error) {
            console.error(`[qq-whitesur-lights] 无法创建遮罩 shader: ${error}`);
            this._maskEffect = null;
        }
    }

    _removeMaskEffect() {
        if (this._maskSurfaceSizeId && this._maskSurface) {
            try {
                this._maskSurface.disconnect(this._maskSurfaceSizeId);
            } catch {
                // The surface may already be gone.
            }
            this._maskSurfaceSizeId = 0;
        }

        if (this._maskEffect && this._maskSurface) {
            try {
                this._maskSurface.remove_effect_by_name(MASK_EFFECT_NAME);
            } catch {
                // The surface may already be gone.
            }
        }

        this._maskEffect = null;
        this._maskSurface = null;
    }

    _updateMaskEffect() {
        if (!this._maskEffect || !this._maskSurface)
            return;

        const dark = this._actor.has_style_class_name('qq-wsl-dark');
        let top;
        let bottom;

        if (this._isLoginWindow) {
            top = dark ? MASK_COLORS.darkLoginTop : MASK_COLORS.lightLogin;
            bottom = dark ? MASK_COLORS.darkLoginBottom : MASK_COLORS.lightLogin;
        } else if (this._isPanelWindow) {
            top = bottom = dark ?
                MASK_COLORS.darkPanel : MASK_COLORS.lightPanel;
        } else {
            top = bottom = dark ?
                MASK_COLORS.darkMain : MASK_COLORS.lightMain;
        }

        const height = Math.max(1, this._maskSurface.height);
        const y1 = Math.min(1, 13 / height);
        const y2 = Math.min(1, 36 / height);
        const x1 = this._isLoginWindow ? 0.93 : 0.88;

        this._maskEffect.updateUniforms(x1, y1, y2, top, bottom);
    }

    _setClass(name, enabled) {
        if (enabled)
            this._actor.add_style_class_name(name);
        else
            this._actor.remove_style_class_name(name);
    }

    _activate(action) {
        if (this._destroyed)
            return;

        const window = this._metaWindow;

        if (action === 'minimize') {
            window.minimize();
        } else if (action === 'maximize') {
            if (window.maximizedHorizontally && window.maximizedVertically)
                window.unmaximize();
            else
                window.maximize();
        } else if (action === 'close') {
            window.delete(global.get_current_time());
        }
    }

    _updateWindowKind() {
        const rect = this._metaWindow.get_frame_rect();
        const login = rect.width === 640 && rect.height === 424;

        // QQ's settings and other secondary "light" windows have no minimum
        // size. The main window requires at least 820x580; separate chat
        // windows require 400x580. This lets us distinguish the flat-header
        // settings panel from normal windows without sampling its pixels.
        let panel = false;
        if (!login) {
            try {
                const [minWidth, minHeight] = this._metaWindow.get_min_size();
                panel = minWidth === 0 && minHeight === 0;
            } catch {
                // Older Meta versions may not expose size hints.
            }

            if (!panel) {
                const title = this._metaWindow.get_title() || '';
                panel = /设置|偏好|settings|preferences/i.test(title);
            }
        }

        if (login === this._isLoginWindow && panel === this._isPanelWindow)
            return;

        this._isLoginWindow = login;
        this._isPanelWindow = panel;
        this._setClass('qq-wsl-login', login);
        this._setClass('qq-wsl-panel', panel);
        this._syncButtonVisibility();
        this._updateInactiveTone();
        this._updateMaskEffect();

        if (this._buttonSize !== undefined)
            this._syncGeometry();
    }

    _syncButtonVisibility() {
        this._buttons.forEach((button, index) => {
            const visible = !this._isLoginWindow ||
                BUTTONS[index].action === 'close';
            button.visible = visible;
            this._inputButtons[index].visible = visible;

            if (!visible) {
                button.remove_style_pseudo_class('hover');
                button.remove_style_pseudo_class('active');
                this._inputButtons[index].remove_style_pseudo_class('hover');
                this._inputButtons[index].remove_style_pseudo_class('active');
            }
        });
    }

    _updateTheme() {
        const settings = St.Settings.get();
        const dark = settings &&
            settings.color_scheme === St.SystemColorScheme.PREFER_DARK;
        this._setClass('qq-wsl-dark', dark);
        this._updateInactiveTone();
        this._updateMaskEffect();
    }

    _syncButtonState() {
        if (this._destroyed)
            return;

        this._setClass('qq-wsl-inactive', !this._metaWindow.appears_focused);
        this._setClass('qq-wsl-maximized',
            this._metaWindow.maximizedHorizontally &&
            this._metaWindow.maximizedVertically);
    }

    _syncHover() {
        if (this._destroyed)
            return;

        const hovered = this._inputButtons.findIndex(button => button.hover);

        this._buttons.forEach((button, index) => {
            if (index === hovered)
                button.add_style_pseudo_class('hover');
            else
                button.remove_style_pseudo_class('hover');
        });
    }

    _syncPressed(index) {
        if (this._destroyed)
            return;

        if (this._inputButtons[index].pressed)
            this._buttons[index].add_style_pseudo_class('active');
        else
            this._buttons[index].remove_style_pseudo_class('active');
    }

    _clearInputState() {
        for (const button of this._buttons) {
            button.remove_style_pseudo_class('hover');
            button.remove_style_pseudo_class('active');
        }
        for (const button of this._inputButtons) {
            button.remove_style_pseudo_class('hover');
            button.remove_style_pseudo_class('active');
        }
    }

    _updateInactiveTone() {
        // QQ's normal dark titlebar is #595959; the login window and the
        // flat settings panel are #111111. WhiteSur's #5d5d5d inactive dots
        // disappear on #595959, so only normal dark windows use the lighter
        // inactive SVG variants.
        const dark = this._actor.has_style_class_name('qq-wsl-dark');
        this._setClass('qq-wsl-inactive-medium',
            dark && !this._isLoginWindow && !this._isPanelWindow);
    }

    _applyMaskStyle() {
        this._actor.set_style(`border-radius: ${this._cornerRadius}px;`);
    }

    syncMetrics() {
        this._dotSize = Math.max(8, this._settings.get_int('dot-size'));
        this._dotGap = Math.max(0, this._settings.get_int('dot-gap'));
        this._rightMargin = Math.max(0, this._settings.get_int('right-margin'));
        this._topMargin = Math.max(0, this._settings.get_int('top-margin'));
        this._maskWidth = Math.max(48, this._settings.get_int('mask-width'));
        this._maskHeight = Math.max(20, this._settings.get_int('mask-height'));
        this._inputHeight = Math.max(this._maskHeight,
            this._settings.get_int('input-height'));
        this._cornerRadius = Math.max(0,
            this._settings.get_int('corner-radius'));
        this._maskInset = Math.max(0,
            this._settings.get_int('mask-inset'));

        this._buttonSize = this._dotSize + this._dotGap;
        this._groupWidth = this._buttonSize * this._buttons.length;

        const buttonY = Math.max(0,
            Math.round((this._maskHeight - this._buttonSize) / 2));
        const dotInset = Math.max(0,
            Math.round((this._buttonSize - this._dotSize) / 2));
        this._maskTop = this._topMargin - buttonY - dotInset;
        this._buttonY = buttonY;

        this._actor.set_size(
            Math.max(1, this._maskWidth - this._maskInset),
            this._maskHeight);
        this._applyMaskStyle();
        this._inputActor.set_size(
            Math.max(1, this._maskWidth),
            this._inputHeight);

        const groupX = this._maskWidth - this._rightMargin - this._groupWidth;

        this._buttons.forEach((button, index) => {
            button.set_size(this._buttonSize, this._buttonSize);
            button.set_position(groupX + index * this._buttonSize, buttonY);

            const icon = this._icons[index];
            icon.set_size(this._dotSize, this._dotSize);
            icon.set_position(
                this._buttonSize - this._dotSize,
                Math.round((this._buttonSize - this._dotSize) / 2)
            );
            icon.set_style(`background-size: ${this._dotSize}px ${this._dotSize}px;`);
        });

        this._inputButtons.forEach((button, index) => {
            button.set_size(this._buttonSize, this._buttonSize);
            button.set_position(
                groupX + index * this._buttonSize,
                this._maskTop + buttonY
            );
        });

        this._syncButtonVisibility();
        this._syncGeometry();
    }

    _effectiveMaskWidth(rect) {
        // Login only keeps the close button. The visual mask stays narrow
        // so the native menu button's hover background is not clipped.
        if (this._isLoginWindow)
            return Math.min(32, this._maskWidth);
        return Math.min(this._maskWidth, rect.width);
    }

    _effectiveInputWidth(rect) {
        // The input layer is transparent, so on the login window it covers
        // the complete native close hit area (including the window edge)
        // without affecting the menu button's visuals.
        if (this._isLoginWindow)
            return Math.min(44, this._maskWidth);
        return this._effectiveMaskWidth(rect);
    }

    _syncGeometry() {
        if (this._destroyed)
            return;

        const rect = this._metaWindow.get_frame_rect();
        const visualWidth = this._effectiveMaskWidth(rect);
        const inputWidth = this._effectiveInputWidth(rect);
        const visualX = Math.round(rect.x + rect.width - visualWidth);
        const inputX = Math.round(rect.x + rect.width - inputWidth);
        const y = Math.round(rect.y + this._maskTop);

        this._actor.set_size(
            Math.max(1, visualWidth - this._maskInset),
            this._maskHeight);
        this._actor.set_position(visualX, y);
        // The input layer is invisible, so it can cover the full width
        // including the last pixel at the window edge. Otherwise QQ's
        // native close button can still receive hover at that edge.
        this._inputActor.set_size(
            Math.max(1, inputWidth),
            this._inputHeight);
        this._inputActor.set_position(inputX, rect.y);

        const visualGroupX = visualWidth - this._rightMargin - this._groupWidth;
        const inputGroupX = inputWidth - this._rightMargin - this._groupWidth;
        const buttonY = Math.round((this._maskHeight - this._buttonSize) / 2);

        this._buttons.forEach((button, index) => {
            button.set_position(visualGroupX + index * this._buttonSize, buttonY);
        });
        this._inputButtons.forEach((button, index) => {
            if (this._isLoginWindow && index === this._inputButtons.length - 1) {
                // Cover QQ's whole native close hover area with the reactive
                // button. A transparent container alone does not reliably
                // block pointer events outside its child buttons.
                button.set_size(Math.max(1, inputWidth), this._inputHeight);
                button.set_position(0, 0);
            } else {
                button.set_size(this._buttonSize, this._buttonSize);
                button.set_position(
                    inputGroupX + index * this._buttonSize,
                    this._maskTop + this._buttonY
                );
            }
        });

        this._updateMaskEffect();
    }

    _isInputOccluded(rect, width) {
        const inputRect = {
            x: rect.x + rect.width - width,
            y: rect.y,
            width,
            height: this._inputHeight,
        };

        try {
            const windows = global.display.sort_windows_by_stacking(
                global.get_window_actors()
                    .map(actor => actor.metaWindow)
                    .filter(window => window !== null));
            const index = windows.indexOf(this._metaWindow);
            if (index < 0)
                return false;

            const activeWorkspace = global.workspace_manager.get_active_workspace();

            for (const window of windows.slice(index + 1)) {
                if (window === this._metaWindow ||
                    window.minimized ||
                    !window.showing_on_its_workspace() ||
                    !window.located_on_workspace(activeWorkspace))
                    continue;

                const type = window.get_window_type();
                if (type === Meta.WindowType.DESKTOP ||
                    type === Meta.WindowType.DOCK)
                    continue;

                const other = window.get_frame_rect();
                if (other.x < inputRect.x + inputRect.width &&
                    other.x + other.width > inputRect.x &&
                    other.y < inputRect.y + inputRect.height &&
                    other.y + other.height > inputRect.y)
                    return true;
            }
        } catch {
            // If stacking cannot be queried, err on the side of showing input.
        }

        return false;
    }

    syncVisibility() {
        if (this._destroyed)
            return;

        const onActiveWorkspace = this._metaWindow.is_on_all_workspaces() ||
            this._metaWindow.located_on_workspace(
                global.workspace_manager.get_active_workspace());

        const visible = onActiveWorkspace &&
            !this._metaWindow.minimized &&
            !this._metaWindow.is_fullscreen() &&
            this._windowActor.visible &&
            !this._overviewActive;

        this._actor.visible = visible;

        if (this._maskEffect)
            this._maskEffect.enabled = visible;

        const rect = this._metaWindow.get_frame_rect();
        const inputVisible = visible &&
            !this._overviewActive &&
            !this._isInputOccluded(rect, this._effectiveInputWidth(rect));
        this._inputActor.visible = inputVisible;

        if (!inputVisible)
            this._clearInputState();

        if (visible) {
            this.raise();
        }
    }

    setOverviewActive(active) {
        this._overviewActive = active;
        this.syncVisibility();
    }

    raise() {
        if (this._destroyed || !this._actor.get_parent())
            return;

        try {
            global.windowGroup.set_child_above_sibling(
                this._actor, this._windowActor);
        } catch {
            // The window actor may already be unmanaging.
        }
    }

    destroy() {
        if (this._destroyed)
            return;

        this._destroyed = true;

        for (const [object, id] of this._connections) {
            try {
                object.disconnect(id);
            } catch {
                // The object may already be destroyed.
            }
        }
        this._connections = [];

        this._removeMaskEffect();
        this._actor.destroy();
        this._inputActor.destroy();

        if (this.onDestroyed)
            this.onDestroyed();
    }
}

export default class QQWhiteSurLightsExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._overlays = new Map();
        this._connections = [];
        this._settingsConnections = [];
        this._restackSource = 0;
        this._overviewActive = Main.overview.visible;

        this._connect(global.display, 'window-created',
            (_display, window) => this._trackWindow(window));
        this._connect(global.display, 'restacked', () => {
            this._queueRestack();
            this._updateAllVisibility();
        });
        this._connect(global.display, 'notify::focus-window',
            () => this._updateAllVisibility());
        this._connect(global.window_manager, 'size-changed',
            () => this._updateAllVisibility());
        this._connect(global.window_manager, 'map',
            (_manager, actor) => this._trackWindow(actor.metaWindow));
        this._connect(global.workspace_manager, 'active-workspace-changed',
            () => this._updateAllVisibility());

        this._connect(Main.overview, 'showing', () => {
            this._overviewActive = true;
            this._updateOverviewState();
        });
        this._connect(Main.overview, 'hidden', () => {
            this._overviewActive = false;
            this._updateOverviewState();
            this._queueRestack();
        });

        this._stSettings = St.Settings.get();
        if (this._stSettings) {
            this._themeConnection = this._stSettings.connect(
                'notify::color-scheme', () => {
                    for (const overlay of this._overlays.values())
                        overlay._updateTheme();
                });
        }

        for (const key of [
            'dot-size',
            'dot-gap',
            'right-margin',
            'top-margin',
            'mask-width',
            'mask-height',
            'input-height',
            'corner-radius',
            'mask-inset',
        ]) {
            this._settingsConnections.push(
                this._settings.connect(`changed::${key}`, () => {
                    for (const overlay of this._overlays.values())
                        overlay.syncMetrics();
                })
            );
        }

        this._settingsConnections.push(
            this._settings.connect('changed::window-classes',
                () => this._rebuildOverlays())
        );

        this._trackExistingWindows();
        this._updateOverviewState();
    }

    disable() {
        if (this._restackSource) {
            GLib.source_remove(this._restackSource);
            this._restackSource = 0;
        }

        for (const overlay of [...this._overlays.values()])
            overlay.destroy();
        this._overlays.clear();

        for (const [object, id] of this._connections) {
            try {
                object.disconnect(id);
            } catch {
                // The object may already be gone.
            }
        }
        this._connections = [];

        if (this._themeConnection && this._stSettings) {
            try {
                this._stSettings.disconnect(this._themeConnection);
            } catch {
                // The settings object may already be gone.
            }
            this._themeConnection = 0;
        }
        this._stSettings = null;

        for (const id of this._settingsConnections) {
            try {
                this._settings.disconnect(id);
            } catch {
                // The settings object may already be gone.
            }
        }
        this._settingsConnections = [];

        this._settings = null;
        this._overviewActive = false;
    }

    _connect(object, signal, callback) {
        const id = object.connect(signal, callback);
        this._connections.push([object, id]);
        return id;
    }

    _trackExistingWindows() {
        for (const actor of global.get_window_actors()) {
            if (actor.metaWindow)
                this._trackWindow(actor.metaWindow);
        }
    }

    _trackWindow(metaWindow) {
        if (!metaWindow || this._overlays.has(metaWindow))
            return;

        if (!this._isTargetWindow(metaWindow))
            return;

        try {
            const overlay = new TrafficLightOverlay(metaWindow, this._settings);
            overlay.onDestroyed = () => {
                if (this._overlays.get(metaWindow) === overlay)
                    this._overlays.delete(metaWindow);
            };
            this._overlays.set(metaWindow, overlay);
            this._queueRestack();
        } catch (error) {
            console.error(`[qq-whitesur-lights] 无法创建覆盖层: ${error}`);
        }
    }

    _isTargetWindow(metaWindow) {
        const configured = this._settings.get_string('window-classes')
            .split(',')
            .map(value => value.trim().toLowerCase())
            .filter(value => value.length > 0);

        const names = [];
        const getters = [
            'get_wm_class',
            'get_wm_class_instance',
            'get_gtk_application_id',
            'get_sandboxed_app_id',
        ];

        for (const getter of getters) {
            try {
                const name = metaWindow[getter]?.();
                if (name)
                    names.push(name.toLowerCase());
            } catch {
                // Some getters are not available on every window.
            }
        }

        if (configured.length === 0)
            return names.some(name => name.includes('qq'));

        return configured.some(expected =>
            names.some(name => name === expected));
    }

    _queueRestack() {
        if (this._restackSource)
            return;

        this._restackSource = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._restackSource = 0;
            this._restackAll();
            return GLib.SOURCE_REMOVE;
        });
    }

    _restackAll() {
        const windows = [...this._overlays.keys()];
        if (windows.length === 0)
            return;

        try {
            const sorted = global.display.sort_windows_by_stacking(windows);
            for (const window of sorted) {
                const overlay = this._overlays.get(window);
                if (overlay) {
                    overlay.raise();
                    overlay.syncVisibility();
                }
            }
        } catch {
            for (const overlay of this._overlays.values()) {
                overlay.raise();
                overlay.syncVisibility();
            }
        }
    }

    _updateAllVisibility() {
        for (const overlay of this._overlays.values())
            overlay.syncVisibility();
    }

    _updateOverviewState() {
        for (const overlay of this._overlays.values())
            overlay.setOverviewActive(this._overviewActive);
        this._queueRestack();
    }

    _rebuildOverlays() {
        for (const overlay of [...this._overlays.values()])
            overlay.destroy();
        this._overlays.clear();
        this._trackExistingWindows();
    }
}
