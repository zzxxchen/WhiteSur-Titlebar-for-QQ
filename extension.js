import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

const BUTTONS = [
    {styleClass: 'qq-wsl-close', action: 'close'},
    {styleClass: 'qq-wsl-min', action: 'minimize'},
    {styleClass: 'qq-wsl-max', action: 'maximize'},
];

// Left side follows the macOS / WhiteSur order (red, yellow, green);
// right side keeps the original QQ / WhiteSur order (yellow, green, red).
const BUTTON_ORDER_LEFT = ['close', 'minimize', 'maximize'];
const BUTTON_ORDER_RIGHT = ['minimize', 'maximize', 'close'];

// QQ's image viewer has a flat #131313 titlebar that is 31-32px tall.
// Match it exactly and keep the mask inside it, otherwise a lighter bar
// (or a strip over the picture) becomes visible.
const IMAGE_VIEWER_MASK_WIDTH = 110;
const IMAGE_VIEWER_MASK_HEIGHT = 32;
const IMAGE_VIEWER_INPUT_HEIGHT = 32;
const IMAGE_VIEWER_TOP_MARGIN = 8;

// Left-side cover widens the strip enough to hide QQ's logo, avatar,
// nickname, and "编辑个性签名" text under the traffic lights.
const LEFT_MASK_WIDTH = 256;

// Keep a drag hit area a few pixels away from the traffic lights so a
// press near a dot is not mistaken for the start of a window drag.
const DRAG_BUTTON_GAP = 4;

// QQ's "关于" window paints its own minimize and close glyphs inside the
// client area on the right. With the traffic lights moved to the left, both
// native glyphs need patches of the surrounding background; the color is
// sampled a few pixels above the dots so it blends with QQ's gradient
// instead of turning the titlebar opaque.
const ABOUT_COVER_RIGHT = 64;
const ABOUT_COVER_TOP = 12;
const ABOUT_COVER_WIDTH = 14;
const ABOUT_COVER_HEIGHT = 9;
// With the traffic lights on the left, the close dot no longer sits over
// QQ's native close glyph either, so cover it with a second sampled patch.
const ABOUT_CLOSE_COVER_RIGHT = 28;
const ABOUT_CLOSE_COVER_TOP = 10;
const ABOUT_CLOSE_COVER_WIDTH = 16;
const ABOUT_CLOSE_COVER_HEIGHT = 13;
const ABOUT_SAMPLE_TOP = 3;
const ABOUT_SAMPLE_HEIGHT = 4;
// One sample covers the columns above both cover patches: it starts at
// right-64 and ends at right-12, so both patches sample the background
// directly above themselves.
const ABOUT_SAMPLE_LEFT = 64;
const ABOUT_SAMPLE_WIDTH = 52;

// Meta.GrabOp values embed META_GRAB_OP_WINDOW_FLAG_UNCONSTRAINED (1 << 10).
// GJS does not expose that flag separately, so derive it from the exported
// enum instead of keeping another magic number in _isHorizontalResize().
const GRAB_OP_UNCONSTRAINED =
    Meta.GrabOp.MOVING_UNCONSTRAINED & ~Meta.GrabOp.MOVING;

// The native titlebar is sampled when the window is damaged (the modal
// overlay causes a repaint), with a throttled fallback for idle windows.
const DIM_SAMPLE_FALLBACK_MS = 500;
const DIM_SAMPLE_MIN_INTERVAL_MS = 200;
const DIM_SAMPLE_DELAY_MS = 50;

class TrafficLightOverlay {
    constructor(metaWindow, controlsSide = 'left') {
        this._metaWindow = metaWindow;
        this._controlsSide = controlsSide === 'right' ? 'right' : 'left';
        this._isLeft = this._controlsSide === 'left';
        this._windowActor = metaWindow.get_compositor_private();
        this._destroyed = false;
        this._closing = false;
        this._overviewActive = false;
        this._hadSizeHints = false;
        this._connections = [];
        this._isLoginWindow = false;
        this._isPanelWindow = false;
        this._isImageViewer = false;
        this._isAboutWindow = false;
        this._isDark = false;
        this._dimmed = false;
        this._aboutCoverColors = [null, null];
        this._sampling = false;
        this._sampleGeneration = 0;
        this._samplingVisible = false;
        this._dimSampleSource = 0;
        this._dimSamplePending = 0;
        this._dimSampleMissed = false;
        this._lastDimSampleStart = 0;
        this._surfaceActor = null;
        this._surfaceSizeId = 0;
        this._resizing = false;
        this._resizeResetSource = 0;
        this._resizeExtraLeft = 0;
        this._resizeExtraRight = 0;
        this.onDestroyed = null;

        if (!this._windowActor)
            throw new Error('QQ window has no compositor actor');

        // Right-side cover: hides QQ's native titlebar controls with a
        // titlebar-colored strip (transparent on the "关于" window, where
        // sampled patches cover the native glyphs instead).
        this._actor = new St.Widget({
            style_class: 'qq-wsl-strip',
            reactive: false,
            can_focus: false,
            x_expand: false,
            y_expand: false,
        });

        // Opaque patches that hide the "关于" window's native minimize and
        // close glyphs. Their background color is filled from the surrounding
        // QQ gradient at runtime.
        this._aboutCover = new St.Widget({
            style_class: 'qq-wsl-about-cover',
            reactive: false,
            can_focus: false,
            x_expand: false,
            y_expand: false,
            visible: false,
        });
        this._actor.add_child(this._aboutCover);

        this._aboutCloseCover = new St.Widget({
            style_class: 'qq-wsl-about-cover',
            reactive: false,
            can_focus: false,
            x_expand: false,
            y_expand: false,
            visible: false,
        });
        this._actor.add_child(this._aboutCloseCover);

        // Traffic-light controls use the same titlebar-colored strip
        // (transparent on the "关于" window). On the left it also hides QQ's
        // logo, avatar, nickname, and signature behind it.
        this._controlsActor = new St.Widget({
            style_class: `qq-wsl-strip qq-wsl-controls ` +
                `qq-wsl-controls-${this._controlsSide}`,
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
            this._controlsActor.add_child(button);
            this._icons.push(icon);
            return button;
        });

        this._visualContainer = new St.Widget({
            reactive: false,
            can_focus: false,
            x_expand: false,
            y_expand: false,
        });
        this._visualContainer.add_child(this._actor);
        this._visualAlignConstraint = new Clutter.AlignConstraint({
            source: this._windowActor,
            align_axis: Clutter.AlignAxis.X_AXIS,
            factor: 1.0,
        });
        this._visualContainer.add_constraint(this._visualAlignConstraint);

        this._controlsContainer = new St.Widget({
            reactive: false,
            can_focus: false,
            x_expand: false,
            y_expand: false,
        });
        this._controlsContainer.add_child(this._controlsActor);
        this._controlsAlignConstraint = new Clutter.AlignConstraint({
            source: this._windowActor,
            align_axis: Clutter.AlignAxis.X_AXIS,
            factor: this._isLeft ? 0.0 : 1.0,
        });
        this._controlsContainer.add_constraint(this._controlsAlignConstraint);
        // The compositor can destroy the surface (and with it our visual
        // containers) before the window actor's own destroy signal runs.
        // Tear the overlay down immediately so queued signals cannot touch
        // disposed actors.
        this._connect(this._visualContainer, 'destroy', () => this.destroy());
        this._connect(this._controlsContainer, 'destroy', () => this.destroy());
        this._attachToSurface();

        // Input layers: shell actors in windowGroup do not reliably block the
        // native button hover/clicks, so use transparent actors in uiGroup.
        // The right actor blocks QQ's native controls (and holds the custom
        // buttons when they are on the right); the left actor holds them
        // when they are on the left. Both are shown only while the QQ window
        // is focused.
        this._inputActor = new St.Widget({
            style_class: 'qq-wsl-input',
            reactive: true,
            can_focus: false,
            x_expand: false,
            y_expand: false,
        });
        this._connect(this._inputActor, 'destroy', () => this.destroy());

        // Dragging must not share an event handler with the traffic lights:
        // a drag that starts on a dot would swallow the release and the
        // St.Button would never emit "clicked". Use a separate transparent
        // actor that covers the blocked right-hand titlebar area.
        this._dragActor = new St.Widget({
            reactive: true,
            can_focus: false,
            x_expand: false,
            y_expand: false,
        });
        this._connect(this._dragActor, 'button-press-event',
            (_actor, event) => this._onInputPress(event));
        this._inputActor.add_child(this._dragActor);

        this._leftInputActor = new St.Widget({
            style_class: 'qq-wsl-input',
            reactive: true,
            can_focus: false,
            x_expand: false,
            y_expand: false,
        });
        this._connect(this._leftInputActor, 'destroy', () => this.destroy());

        // Empty part of the left mask still drags the window and blocks
        // clicks from reaching QQ's hidden avatar/signature area.
        this._leftDragActor = new St.Widget({
            reactive: true,
            can_focus: false,
            x_expand: false,
            y_expand: false,
        });
        this._connect(this._leftDragActor, 'button-press-event',
            (_actor, event) => this._onInputPress(event));
        this._leftInputActor.add_child(this._leftDragActor);

        this._buttonInputActor = this._isLeft
            ? this._leftInputActor
            : this._inputActor;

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
            // A stale St.Button.hover can make "notify::hover" silent on the
            // first real pointer enter after a minimize/restore. The crossing
            // events always fire, so use them to re-derive the visual state;
            // connect_after runs once St.Button has updated its own hover.
            button.connect_after('enter-event', () => {
                this._syncHover();
                return Clutter.EVENT_PROPAGATE;
            });
            button.connect_after('leave-event', () => {
                this._syncHover();
                return Clutter.EVENT_PROPAGATE;
            });
            button.connect('notify::pressed', () => this._syncPressed(index));
            button.connect('clicked', () => this._activate(action));
            this._buttonInputActor.add_child(button);
            return button;
        });

        Main.uiGroup.add_child(this._inputActor);
        Main.uiGroup.add_child(this._leftInputActor);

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
            this._syncGeometry();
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
            () => this._attachToSurface());
        this._connect(this._windowActor, 'damaged',
            () => this._onWindowDamaged());
        this._connect(this._windowActor, 'destroy', () => this.destroy());
        this._connect(global.window_manager, 'destroy',
            (_manager, actor) => this._onWindowDestroying(actor));

        // The overlay is laid out one frame behind the surface during a
        // horizontal resize, which briefly exposes QQ's native buttons.
        // Lengthen the mask only while a horizontal resize is in progress,
        // so the idle titlebar is unchanged.
        this._connect(global.display, 'grab-op-begin',
            (_display, window, op) => this._onGrabOp(window, op, true));
        this._connect(global.display, 'grab-op-end',
            (_display, window, op) => this._onGrabOp(window, op, false));

        this._attachToSurface();
        this._updateWindowKind();
        this._updateTheme();
        this._syncButtonState();
        this.syncMetrics();
        this.syncVisibility();
        this.raise();

        // QQ paints its own modal dim layer inside the window. Sample the
        // native titlebar when the window is damaged so the mask follows
        // the overlay within a frame or two; the slower fallback covers
        // windows that are not repainting.
        this._dimSampleSource = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, DIM_SAMPLE_FALLBACK_MS, () => {
                if (this._destroyed)
                    return GLib.SOURCE_REMOVE;

                // Do not wake up for hidden/minimized/closing windows. The
                // timer keeps running, so sampling resumes after unminimize.
                if (!this._closing &&
                    !this._metaWindow.minimized &&
                    this._windowActor.visible &&
                    this._visualContainer.visible)
                    this._scheduleDimSample(DIM_SAMPLE_DELAY_MS);

                return GLib.SOURCE_CONTINUE;
            });
        this._scheduleDimSample(DIM_SAMPLE_DELAY_MS);
    }

    _connect(object, signal, callback) {
        const id = object.connect(signal, callback);
        this._connections.push([object, id]);
        return id;
    }

    _onGrabOp(window, op, begin) {
        if (this._destroyed || window !== this._metaWindow)
            return;

        if (begin) {
            if (!this._isHorizontalResize(op))
                return;

            this._cancelResizeReset();
            this._resizing = true;
            this._syncGeometry();
            return;
        }

        // A compositor move/resize grab swallows pointer events, so the
        // input layer may keep stale hover/active pseudo-classes.
        this._clearInputState();

        if (!this._resizing)
            return;

        // Keep the extended mask for a couple of frames after the pointer
        // is released, so the final allocation can catch up before the
        // titlebar returns to its normal width.
        this._cancelResizeReset();
        this._resizeResetSource = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, 150, () => {
                this._resizeResetSource = 0;
                this._resizing = false;
                this._syncGeometry();
                return GLib.SOURCE_REMOVE;
            });
    }

    _onInputPress(event) {
        if (this._destroyed || event.get_button() !== 1)
            return Clutter.EVENT_PROPAGATE;

        // Presses on a traffic light belong to the St.Button, not a drag.
        const source = event.get_source();
        if (source && this._inputButtons.some(button =>
            source === button || button.contains(source)))
            return Clutter.EVENT_PROPAGATE;

        if (this._metaWindow.allows_move &&
            !this._metaWindow.allows_move())
            return Clutter.EVENT_PROPAGATE;

        const sprite = this._findPointerSprite(event.get_source_device());
        if (!sprite)
            return Clutter.EVENT_PROPAGATE;

        // Never pass a null sprite to begin_grab_op: Mutter records it as
        // the leading sprite and then ignores every later motion/release
        // event, which leaves the grab active until another click.
        try {
            const started = this._metaWindow.begin_grab_op(
                Meta.GrabOp.MOVING_UNCONSTRAINED,
                sprite,
                event.get_time(),
                null);
            return started ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
        } catch (error) {
            console.error(
                `[qq-whitesur-lights] 无法开始窗口拖动: ${error}`);
            return Clutter.EVENT_PROPAGATE;
        }
    }

    _findPointerSprite(device) {
        let firstPointer = null;
        let matched = null;

        try {
            global.stage.foreach_sprite((_stage, candidate) => {
                if (candidate.get_role() !== Clutter.SpriteRole.POINTER)
                    return true;

                if (!firstPointer)
                    firstPointer = candidate;

                if (device) {
                    let spriteDevice = null;
                    try {
                        spriteDevice = candidate.get_property('sprite-device');
                    } catch {
                        // The property may not be exposed on older Clutter.
                    }
                    if (spriteDevice === device) {
                        matched = candidate;
                        return false;
                    }
                }

                return true;
            });
        } catch (error) {
            console.error(
                `[qq-whitesur-lights] 无法获取指针 sprite: ${error}`);
        }

        // A touchpad may report a different source device than the pointer
        // sprite, so fall back to the first pointer sprite instead of
        // refusing to start the drag.
        return matched || firstPointer;
    }

    _cancelResizeReset() {
        if (!this._resizeResetSource)
            return;

        try {
            GLib.source_remove(this._resizeResetSource);
        } catch {
            // The source may already have fired.
        }
        this._resizeResetSource = 0;
    }

    _isHorizontalResize(op) {
        // Strip the unconstrained flag so corner/east/west resizes compare
        // equal to the plain enum values.
        op &= ~GRAB_OP_UNCONSTRAINED;

        switch (op) {
        case Meta.GrabOp.RESIZING_E:
        case Meta.GrabOp.RESIZING_W:
        case Meta.GrabOp.RESIZING_NE:
        case Meta.GrabOp.RESIZING_NW:
        case Meta.GrabOp.RESIZING_SE:
        case Meta.GrabOp.RESIZING_SW:
            return true;
        default:
            return false;
        }
    }

    _onWindowDestroying(actor) {
        if (this._destroyed || this._closing || actor !== this._windowActor)
            return;

        this._closing = true;

        // QQ withdraws its X window before Mutter finishes the close
        // animation. The visual layers normally live inside the surface
        // actor, which stops painting at that point, while the window actor
        // still animates its last frame. Move both layers up to the window
        // actor so they fade and scale with that frame instead of exposing
        // QQ's native titlebar buttons.
        const containers = [this._visualContainer, this._controlsContainer]
            .filter(Boolean);
        for (const container of containers) {
            try {
                const parent = container.get_parent();
                if (!parent || parent === this._windowActor)
                    continue;
                parent.remove_child(container);
                this._windowActor.add_child(container);
            } catch {
                // The surface or window actor may already be unmanaging.
            }
        }
        this.raise();
    }

    _attachToSurface() {
        if (this._destroyed || this._closing)
            return;

        const surface = this._windowActor.get_first_child();
        if (!surface || surface === this._surfaceActor)
            return;

        if (this._surfaceSizeId) {
            try {
                this._surfaceActor.disconnect(this._surfaceSizeId);
            } catch {
                // The old surface may already be gone.
            }
            this._surfaceSizeId = 0;
        }

        for (const container of [this._visualContainer, this._controlsContainer]) {
            if (!container.get_parent())
                continue;
            try {
                container.get_parent().remove_child(container);
            } catch {
                // The old surface may already be gone.
            }
        }

        this._surfaceActor = surface;
        this._visualAlignConstraint.source = surface;
        this._controlsAlignConstraint.source = surface;
        surface.add_child(this._visualContainer);
        surface.add_child(this._controlsContainer);
        // A new surface may have different content; discard a sample that
        // started against the previous one.
        this._sampleGeneration++;
        this._surfaceSizeId = surface.connect(
            'notify::size', () => this._syncGeometry());
        this._syncGeometry();
        this.raise();
    }

    _setClass(name, enabled) {
        if (this._destroyed)
            return;

        for (const actor of [this._actor, this._controlsActor]) {
            if (enabled)
                actor.add_style_class_name(name);
            else
                actor.remove_style_class_name(name);
        }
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
        if (this._destroyed)
            return;

        const hadSizeHints = this._hadSizeHints;

        const rect = this._metaWindow.get_frame_rect();
        const title = this._metaWindow.get_title() || '';
        const settingsTitle = /设置|偏好|settings|preferences/i.test(title);
        const imageTitle = /图片查看器|image\s*viewer|photo\s*viewer/i.test(title);
        const aboutTitle = /^(?:关于(?:\s*QQ)?|about(?:\s*QQ)?)$/i.test(title.trim());
        const about = aboutTitle;
        const login = !about && rect.width === 640 && rect.height === 424;

        // QQ's settings and other secondary "light" windows have no minimum
        // size. The main window requires at least 820x580; separate chat
        // windows require 400x580. This lets us distinguish the flat-header
        // settings panel from normal windows without sampling its pixels.
        //
        // QQ's image viewer is titled "图片查看器" and paints its own dark
        // titlebar regardless of the shell theme. Treat it as a dark
        // window of its own.
        //
        // The "关于 QQ" window has its own purple gradient background and
        // is not a settings or image window, so it keeps the normal button
        // set but uses a transparent strip (handled in the stylesheet).
        let panel = false;
        let image = imageTitle;
        let minWidth = -1;
        let minHeight = -1;

        if (!login && !about) {
            try {
                [minWidth, minHeight] = this._metaWindow.get_min_size();
            } catch {
                // Older Meta versions may not expose size hints.
            }

            if (minWidth === 0 && minHeight === 0) {
                // A QQ-titled, hint-less window is normally the image
                // viewer. Chat windows briefly report zero hints while
                // closing, so only use this inference when the window never
                // had a real minimum size; a known normal window must not
                // shrink its mask mid-close.
                if (!image && !settingsTitle && !hadSizeHints &&
                    /^qq$/i.test(title.trim()))
                    image = true;

                if (!image)
                    panel = true;
            } else if (settingsTitle) {
                panel = true;
            }

            if (minWidth > 0 && minHeight > 0)
                this._hadSizeHints = true;
        }

        if (login === this._isLoginWindow &&
            panel === this._isPanelWindow &&
            image === this._isImageViewer &&
            about === this._isAboutWindow)
            return;

        // The sample's base brightness depends on the window kind. Invalidate
        // any sample already in flight so its pixels cannot be interpreted
        // with the new kind's brightness.
        this._sampleGeneration++;

        const loginChanged = login !== this._isLoginWindow;
        const aboutChanged = about !== this._isAboutWindow;
        const imageChanged = image !== this._isImageViewer;
        this._isLoginWindow = login;
        this._isPanelWindow = panel;
        this._isImageViewer = image;
        this._isAboutWindow = about;
        this._setClass('qq-wsl-login', login);
        this._setClass('qq-wsl-panel', panel);
        this._setClass('qq-wsl-image', image);
        this._setClass('qq-wsl-about', about);
        this._updateTheme();
        this._syncButtonVisibility();

        if (imageChanged || loginChanged || aboutChanged)
            this.syncMetrics();
        else if (this._buttonSize !== undefined)
            this._syncGeometry();
    }

    _isButtonVisible(index) {
        // Login keeps only the close dot. The "关于" window has no native
        // maximize control, so it keeps minimize and close only.
        if (this._isLoginWindow)
            return BUTTONS[index].action === 'close';
        if (this._isAboutWindow)
            return BUTTONS[index].action !== 'maximize';
        return true;
    }

    _orderedButtonIndices() {
        const actions = this._isLeft ? BUTTON_ORDER_LEFT : BUTTON_ORDER_RIGHT;
        return actions
            .map(action => BUTTONS.findIndex(button => button.action === action))
            .filter(index => index >= 0 && this._isButtonVisible(index));
    }

    _pointerOverInput(index) {
        const button = this._inputButtons[index];
        if (!this._buttonInputActor || !this._buttonInputActor.visible ||
            !button.visible)
            return false;

        let x, y, width, height;
        try {
            [x, y] = button.get_transformed_position();
            [width, height] = button.get_transformed_size();
        } catch {
            return button.hover;
        }

        if (width <= 0 || height <= 0)
            return false;

        const [pointerX, pointerY] = global.get_pointer();
        return pointerX >= x && pointerX < x + width &&
            pointerY >= y && pointerY < y + height;
    }

    _syncButtonVisibility() {
        if (this._destroyed)
            return;

        this._buttons.forEach((button, index) => {
            const visible = this._isButtonVisible(index);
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
        if (this._destroyed)
            return;

        const settings = St.Settings.get();
        const dark = this._isImageViewer || (settings &&
            settings.color_scheme === St.SystemColorScheme.PREFER_DARK);
        if (this._isDark !== dark) {
            this._sampleGeneration++;
            this._aboutCoverColors = [null, null];
        }
        this._isDark = dark;
        this._setClass('qq-wsl-dark', dark);
        this._updateInactiveTone();
        this._updateAboutCoverTone();
    }

    _updateAboutCoverTone() {
        if (this._destroyed || !this._aboutCover)
            return;

        // Fallback until the first background sample arrives; the About
        // window is white-ish in the light theme and deep purple in dark.
        const fallback = this._isDark
            ? 'background-color: rgb(42, 25, 52);'
            : 'background-color: rgb(241, 240, 255);';
        for (const [index, cover] of [this._aboutCover, this._aboutCloseCover]
            .entries()) {
            if (this._aboutCoverColors[index])
                continue;
            cover.set_style(fallback);
        }
    }

    _syncButtonState() {
        if (this._destroyed)
            return;

        this._setClass('qq-wsl-inactive', !this._metaWindow.appears_focused);
        this._setClass('qq-wsl-maximized',
            this._metaWindow.maximizedHorizontally &&
            this._metaWindow.maximizedVertically);
    }

    _setDimmed(dimmed) {
        if (this._destroyed || this._dimmed === dimmed)
            return;

        this._dimmed = dimmed;
        this._setClass('qq-wsl-dimmed', dimmed);
    }

    _baseTitlebarBrightness() {
        if (this._isImageViewer)
            return 19;

        if (this._isLoginWindow)
            return this._isDark ? 31 : 247;

        if (this._isPanelWindow)
            return this._isDark ? 17 : 245;

        return this._isDark ? 89 : 242;
    }

    _onWindowDamaged() {
        if (this._destroyed || this._closing)
            return;

        if (this._sampling) {
            // The current sample may have read the frame before this damage.
            this._dimSampleMissed = true;
            return;
        }

        const elapsed = GLib.get_monotonic_time() / 1000 -
            this._lastDimSampleStart;
        const wait = Math.max(DIM_SAMPLE_DELAY_MS,
            DIM_SAMPLE_MIN_INTERVAL_MS - elapsed);
        this._scheduleDimSample(wait);
    }

    _scheduleDimSample(delayMs) {
        if (this._destroyed || this._closing || this._dimSamplePending)
            return;

        this._dimSamplePending = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, Math.max(0, Math.round(delayMs)),
            () => {
                this._dimSamplePending = 0;
                this._lastDimSampleStart = GLib.get_monotonic_time() / 1000;
                this._updateDimState();
                return GLib.SOURCE_REMOVE;
            });
    }

    _updateDimState() {
        if (this._destroyed || this._closing)
            return;

        // The login header and the "关于 QQ" page have their own gradient
        // backgrounds and no invite-style modal. Never apply the dimmed
        // titlebar color there.
        if (this._isLoginWindow ||
            this._metaWindow.minimized ||
            !this._visualContainer ||
            !this._visualContainer.visible) {
            this._setDimmed(false);
            return;
        }

        if (this._isAboutWindow) {
            this._setDimmed(false);
            this._sampleTitlebar();
            return;
        }

        this._sampleTitlebar();
    }

    async _sampleTitlebar() {
        if (this._destroyed || this._closing || this._sampling)
            return;

        const rect = this._metaWindow.get_frame_rect();
        // MetaWindowActor.paint_to_content() expects its clip in the window
        // actor's parent coordinate space (the stage, because window_group
        // sits at 0,0). get_frame_rect() is already in that space, so do not
        // subtract the actor's buffer position here. Mutter intersects the
        // clip with the actor's own buffer rect, and GNOME Shell's
        // windowManager.js passes oldFrameRect the same way.
        const about = this._isAboutWindow;
        const sampleWidth = about ? ABOUT_SAMPLE_WIDTH : 24;
        const sampleHeight = about ? ABOUT_SAMPLE_HEIGHT : 8;
        const maskWidth = this._effectiveInputWidth(rect);
        // For the "关于" window sample the columns above both cover patches,
        // a few pixels above the dots, so each painted color matches the
        // gradient directly behind the native glyph it hides.
        const sampleX = about
            ? rect.x + rect.width - ABOUT_SAMPLE_LEFT
            : rect.x + rect.width - maskWidth - 40;
        const sampleY = about
            ? rect.y + ABOUT_SAMPLE_TOP
            : rect.y + 10;

        if (about) {
            if (rect.width < ABOUT_SAMPLE_LEFT + 8 ||
                rect.height < ABOUT_SAMPLE_TOP + sampleHeight + 8)
                return;
        } else if (rect.width < maskWidth + sampleWidth + 80 ||
            rect.height < sampleHeight + 20 ||
            sampleX < rect.x + 8) {
            // Keep the sample inside the native titlebar, well to the left
            // of our own mask so the mask background cannot pollute it.
            return;
        }

        this._sampling = true;
        const generation = this._sampleGeneration;
        let stream = null;

        try {
            const sample = new Mtk.Rectangle({
                x: sampleX,
                y: sampleY,
                width: sampleWidth,
                height: sampleHeight,
            });
            const content = this._windowActor.paint_to_content(sample);
            if (!content)
                return;

            const texture = content.get_texture();
            if (!texture)
                return;

            stream = Gio.MemoryOutputStream.new_resizable();
            const pixbuf = await Shell.Screenshot.composite_to_stream(
                texture, 0, 0, -1, -1, 1,
                null, 0, 0, 1, stream);

            if (this._destroyed || !this._visualContainer || !pixbuf)
                return;

            if (this._metaWindow.minimized ||
                !this._visualContainer.visible)
                return;

            if (generation !== this._sampleGeneration) {
                // Window kind, theme, or surface changed while the async
                // texture read was in flight. Re-sample instead of applying
                // pixels to the new state.
                this._dimSampleMissed = true;
                return;
            }

            const pixels = pixbuf.get_pixels();
            const width = pixbuf.get_width();
            const height = pixbuf.get_height();
            const stride = pixbuf.get_rowstride();
            const channels = pixbuf.get_n_channels();
            if (width <= 0 || height <= 0)
                return;

            const values = [];
            let red = 0;
            let green = 0;
            let blue = 0;
            let count = 0;
            const closeStart = ABOUT_SAMPLE_LEFT - ABOUT_CLOSE_COVER_RIGHT;
            const aboutTotals = [
                {red: 0, green: 0, blue: 0, count: 0},
                {red: 0, green: 0, blue: 0, count: 0},
            ];
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const offset = y * stride + x * channels;
                    if (channels === 4 && pixels[offset + 3] < 128)
                        continue;
                    if (about) {
                        const column = Math.min(sampleWidth - 1,
                            Math.floor(x * sampleWidth / width));
                        let region = -1;
                        if (column < ABOUT_COVER_WIDTH)
                            region = 0;
                        else if (column >= closeStart &&
                            column < closeStart + ABOUT_CLOSE_COVER_WIDTH)
                            region = 1;
                        if (region >= 0) {
                            const totals = aboutTotals[region];
                            totals.red += pixels[offset];
                            totals.green += pixels[offset + 1];
                            totals.blue += pixels[offset + 2];
                            totals.count++;
                        }
                        continue;
                    }
                    values.push(
                        (pixels[offset] +
                         pixels[offset + 1] +
                         pixels[offset + 2]) / 3);
                    red += pixels[offset];
                    green += pixels[offset + 1];
                    blue += pixels[offset + 2];
                    count++;
                }
            }

            if (about) {
                const covers = [this._aboutCover, this._aboutCloseCover];
                for (let index = 0; index < covers.length; index++) {
                    const totals = aboutTotals[index];
                    if (!covers[index] || totals.count === 0)
                        continue;
                    this._aboutCoverColors[index] = [
                        Math.round(totals.red / totals.count),
                        Math.round(totals.green / totals.count),
                        Math.round(totals.blue / totals.count),
                    ];
                    const color = this._aboutCoverColors[index];
                    covers[index].set_style(
                        `background-color: rgb(${color[0]}, ` +
                        `${color[1]}, ${color[2]});`);
                }
                return;
            }

            if (values.length === 0 || count === 0)
                return;

            values.sort((a, b) => a - b);
            const median = values[Math.floor(values.length / 2)];
            const base = this._baseTitlebarBrightness();

            // QQ's modal overlay is roughly a 50% black layer, so the
            // dimmed titlebar is clearly darker than the normal one in
            // both light and dark themes. Ignore nearly-black samples,
            // which usually mean the actor has not been painted yet.
            if (median >= base * 0.2)
                this._setDimmed(median < base * 0.7);
        } catch {
            // The actor may be between frames, moving, or unmanaging.
        } finally {
            if (stream) {
                try {
                    stream.close(null);
                } catch {
                    // The stream may already be closed.
                }
            }
            this._sampling = false;

            if (this._dimSampleMissed) {
                this._dimSampleMissed = false;
                const elapsed = GLib.get_monotonic_time() / 1000 -
                    this._lastDimSampleStart;
                const wait = Math.max(DIM_SAMPLE_DELAY_MS,
                    DIM_SAMPLE_MIN_INTERVAL_MS - elapsed);
                this._scheduleDimSample(wait);
            }
        }
    }

    _syncHover() {
        if (this._destroyed)
            return;

        // St.Button.hover can stay stale when the window is minimized or a
        // compositor grab swallows the pointer, then be re-asserted when the
        // input layer is shown again. Only treat a button as hovered when
        // the pointer is actually inside its current stage rectangle, so a
        // restored window does not show a hover dot under the dock cursor.
        const hovered = this._inputButtons.findIndex((button, index) =>
            button.hover && this._pointerOverInput(index));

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
        if (this._destroyed)
            return;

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
        if (this._destroyed)
            return;

        // QQ's normal dark titlebar is #595959; the login window and the
        // flat settings panel are #111111. WhiteSur's #5d5d5d inactive dots
        // disappear on #595959, so only normal dark windows use the lighter
        // inactive SVG variants.
        const dark = this._actor.has_style_class_name('qq-wsl-dark');
        this._setClass('qq-wsl-inactive-medium',
            dark && !this._isLoginWindow && !this._isPanelWindow);
    }

    _applyMaskStyle() {
        if (this._destroyed)
            return;

        for (const actor of [this._actor, this._controlsActor])
            actor.set_style(`border-radius: ${this._cornerRadius}px;`);
    }

    syncMetrics() {
        if (this._destroyed)
            return;

        this._dotSize = 16;
        this._dotGap = 8;
        this._rightMargin = 12;
        // Dot top: (40px titlebar - 16px dot) / 2 = 12, centering the dots.
        this._topMargin = 12;
        this._maskWidth = 150;
        this._maskHeight = 28;
        this._inputHeight = 48;
        this._cornerRadius = 12;
        this._maskInset = 1;
        this._resizeExtraLeft = 240;
        this._resizeExtraRight = 0;

        if (this._isImageViewer) {
            // The viewer's titlebar has a fixed height and color, so pin
            // the mask to it instead of reusing the main-window settings.
            this._maskWidth = IMAGE_VIEWER_MASK_WIDTH;
            this._maskHeight = IMAGE_VIEWER_MASK_HEIGHT;
            this._inputHeight = IMAGE_VIEWER_INPUT_HEIGHT;
            this._topMargin = IMAGE_VIEWER_TOP_MARGIN;
            // The dots are centered vertically, so the top gap is
            // IMAGE_VIEWER_TOP_MARGIN. Give the right edge the same gap
            // (the mask itself is inset by mask-inset from the window).
            this._rightMargin = Math.max(0,
                IMAGE_VIEWER_TOP_MARGIN - this._maskInset);
        }

        this._buttonSize = this._dotSize + this._dotGap;

        // Login only has the close dot; the "关于" window has minimize and
        // close but no maximize. Lay out only the visible dots so the group
        // stays aligned to the chosen side without leaving holes.
        //
        // Keep the normal 24px spacing so the two dots read the same as the
        // three-button titlebars. The About window's native buttons sit a
        // little higher, so only the vertical margin differs.
        let visibleCount = this._buttons.length;
        this._groupStep = this._buttonSize;
        if (this._isLoginWindow) {
            visibleCount = 1;
        } else if (this._isAboutWindow) {
            visibleCount = 2;
            this._topMargin = 8;
        }
        // Keep the gap from the left window edge equal to the gap from
        // the top edge for every window kind.
        this._leftMargin = this._topMargin;
        this._groupWidth = this._buttonSize +
            Math.max(0, visibleCount - 1) * this._groupStep;
        this._leftMaskWidth = LEFT_MASK_WIDTH;
        this._leftInputWidth = this._leftMaskWidth;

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
        this._controlsActor.set_size(
            Math.max(1, (this._isLeft
                ? this._leftMaskWidth
                : this._maskWidth) - this._maskInset),
            this._maskHeight);
        this._inputActor.set_size(
            Math.max(1, this._maskWidth),
            this._inputHeight);
        this._leftInputActor.set_size(
            Math.max(1, this._leftInputWidth),
            this._inputHeight);

        this._aboutCover.visible = this._isAboutWindow;
        this._aboutCloseCover.visible = this._isAboutWindow && this._isLeft;
        if (this._isAboutWindow) {
            this._aboutCover.set_position(
                this._maskWidth - ABOUT_COVER_RIGHT,
                ABOUT_COVER_TOP - this._maskTop);
            this._aboutCover.set_size(ABOUT_COVER_WIDTH, ABOUT_COVER_HEIGHT);
            if (this._isLeft) {
                this._aboutCloseCover.set_position(
                    this._maskWidth - ABOUT_CLOSE_COVER_RIGHT,
                    ABOUT_CLOSE_COVER_TOP - this._maskTop);
                this._aboutCloseCover.set_size(
                    ABOUT_CLOSE_COVER_WIDTH, ABOUT_CLOSE_COVER_HEIGHT);
            }
        }

        const groupX = this._isLeft
            ? this._leftMargin
            : this._maskWidth - this._rightMargin - this._groupWidth;
        const iconX = this._isLeft ? 0 : this._buttonSize - this._dotSize;

        this._buttons.forEach((button, index) => {
            button.set_size(this._buttonSize, this._buttonSize);

            const icon = this._icons[index];
            icon.set_size(this._dotSize, this._dotSize);
            icon.set_position(
                iconX,
                Math.round((this._buttonSize - this._dotSize) / 2)
            );
            icon.set_style(`background-size: ${this._dotSize}px ${this._dotSize}px;`);
        });

        const ordered = this._orderedButtonIndices();
        ordered.forEach((index, slot) => {
            this._buttons[index].set_position(
                groupX + slot * this._groupStep, buttonY);

            const input = this._inputButtons[index];
            input.set_size(this._buttonSize, this._buttonSize);
            input.set_position(
                groupX + slot * this._groupStep,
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

    _effectiveLeftWidth(rect) {
        return Math.min(this._leftMaskWidth, rect.width);
    }

    _effectiveLeftInputWidth(rect) {
        return Math.min(this._leftInputWidth, rect.width);
    }

    _syncGeometry() {
        if (this._destroyed || this._maskTop === undefined)
            return;

        const rect = this._metaWindow.get_frame_rect();
        const buffer = this._metaWindow.get_buffer_rect();
        const visualWidth = this._effectiveMaskWidth(rect);
        const inputWidth = this._effectiveInputWidth(rect);
        // Never extend past the window's left edge, otherwise a narrow
        // settings window would show the mask bar on the desktop.
        const extraLeft = this._resizing
            ? Math.min(this._resizeExtraLeft,
                Math.max(0, rect.width - visualWidth))
            : 0;
        const extraRight = this._resizing ? this._resizeExtraRight : 0;
        const extendedWidth = visualWidth + extraLeft + extraRight;
        const inputX = Math.round(
            rect.x + rect.width - inputWidth - extraLeft);

        if (this._surfaceActor) {
            const frameRight = rect.x + rect.width;
            const bufferRight = buffer.x + buffer.width;
            const shadowRight = bufferRight - frameRight;
            const shadowLeft = Math.max(0, rect.x - buffer.x);
            const frameTop = rect.y - buffer.y;

            this._visualContainer.set_width(
                Math.max(1, extendedWidth + shadowRight));
            this._visualContainer.set_height(this._maskHeight);
            this._visualContainer.set_y(frameTop + this._maskTop);

            this._actor.set_size(
                Math.max(1, extendedWidth - this._maskInset),
                this._maskHeight);
            // The actor's right edge stays where the base mask ends; the
            // extra width is added to the left, and any right extension
            // pushes the actor past the window edge only while resizing.
            this._actor.set_position(extraRight, 0);

            if (this._isLeft) {
                const leftWidth = this._effectiveLeftWidth(rect);
                this._controlsContainer.set_width(
                    Math.max(1, leftWidth + shadowLeft));
                this._controlsContainer.set_height(this._maskHeight);
                this._controlsContainer.set_y(frameTop + this._maskTop);
                this._controlsActor.set_size(
                    Math.max(1, leftWidth - this._maskInset),
                    this._maskHeight);
                this._controlsActor.set_position(shadowLeft, 0);
            } else {
                this._controlsContainer.set_width(
                    Math.max(1, extendedWidth + shadowRight));
                this._controlsContainer.set_height(this._maskHeight);
                this._controlsContainer.set_y(frameTop + this._maskTop);
                this._controlsActor.set_size(
                    Math.max(1, extendedWidth - this._maskInset),
                    this._maskHeight);
                this._controlsActor.set_position(extraRight, 0);
            }
        }

        // The right input layer is invisible, so it can cover the full width
        // including the last pixel at the window edge. Otherwise QQ's
        // native close button can still receive hover at that edge.
        this._inputActor.set_size(
            Math.max(1, inputWidth + extraLeft + extraRight),
            this._inputHeight);
        this._inputActor.set_position(inputX, rect.y);

        // The left input layer only covers the custom traffic lights.
        const leftInputWidth = this._effectiveLeftInputWidth(rect);
        this._leftInputActor.set_size(
            Math.max(1, leftInputWidth), this._inputHeight);
        this._leftInputActor.set_position(Math.round(rect.x), rect.y);

        const buttonY = Math.round((this._maskHeight - this._buttonSize) / 2);
        const ordered = this._orderedButtonIndices();

        if (this._isLeft) {
            const visualGroupX = this._leftMargin;

            // The right-hand native controls are covered by the transparent
            // blocker; let dragging work anywhere on that covered strip.
            // Login windows are not draggable through this layer.
            const dragWidth = inputWidth + extraLeft + extraRight;
            this._dragActor.set_size(
                Math.max(1, dragWidth),
                Math.max(1, this._maskHeight));
            this._dragActor.set_position(0, this._maskTop);
            this._dragActor.visible = !this._isLoginWindow && dragWidth > 0;

            const leftDragX = this._leftMargin + this._groupWidth;
            const leftDragWidth = leftInputWidth - leftDragX;
            this._leftDragActor.set_size(
                Math.max(1, leftDragWidth),
                Math.max(1, this._maskHeight));
            this._leftDragActor.set_position(leftDragX, this._maskTop);
            this._leftDragActor.visible =
                !this._isLoginWindow && leftDragWidth > 0;

            ordered.forEach((index, slot) => {
                this._buttons[index].set_position(
                    visualGroupX + slot * this._groupStep, buttonY);

                const input = this._inputButtons[index];
                if (this._isLoginWindow) {
                    // Keep the close hit area at the masked corner's edge;
                    // the rest of the strip stays blocked by the container.
                    input.set_size(
                        Math.max(1, Math.min(44, leftInputWidth)),
                        this._inputHeight);
                    input.set_position(0, 0);
                } else {
                    input.set_size(this._buttonSize, this._buttonSize);
                    input.set_position(
                        this._leftMargin + slot * this._groupStep,
                        this._maskTop + this._buttonY
                    );
                }
            });
        } else {
            const visualGroupX = visualWidth + extraLeft -
                this._rightMargin - this._groupWidth;
            const inputGroupX = inputWidth + extraLeft -
                this._rightMargin - this._groupWidth;

            // The drag surface ends before the traffic-light hit areas. It is
            // hidden on the login window, where the close button fills the
            // whole input layer.
            const dragWidth = Math.max(0, inputGroupX - DRAG_BUTTON_GAP);
            this._dragActor.set_size(
                Math.max(1, dragWidth),
                Math.max(1, this._maskHeight));
            this._dragActor.set_position(0, this._maskTop);
            this._dragActor.visible = !this._isLoginWindow && dragWidth > 0;
            this._leftDragActor.set_size(1, 1);
            this._leftDragActor.set_position(0, 0);
            this._leftDragActor.visible = false;

            ordered.forEach((index, slot) => {
                this._buttons[index].set_position(
                    visualGroupX + slot * this._groupStep, buttonY);

                const input = this._inputButtons[index];
                if (this._isLoginWindow) {
                    input.set_size(
                        Math.max(1, inputWidth + extraLeft + extraRight),
                        this._inputHeight);
                    input.set_position(0, 0);
                } else if (BUTTONS[index].action === 'close') {
                    const closeWidth = this._buttonSize + this._rightMargin +
                        extraRight;
                    input.set_size(
                        Math.max(1, closeWidth), this._buttonSize);
                    input.set_position(
                        inputWidth + extraLeft - this._buttonSize -
                            this._rightMargin,
                        this._maskTop + this._buttonY
                    );
                } else {
                    const coverX = this._maskWidth - ABOUT_COVER_RIGHT;
                    const x = this._isAboutWindow
                        ? Math.min(inputGroupX, coverX)
                        : inputGroupX + slot * this._groupStep;
                    const width = this._isAboutWindow
                        ? inputGroupX + this._groupStep - x
                        : this._buttonSize;
                    input.set_size(Math.max(1, width), this._buttonSize);
                    input.set_position(x, this._maskTop + this._buttonY);
                }
            });
        }

        this._syncInputInteractivity();
    }

    _getHigherWindows() {
        const windows = global.display.sort_windows_by_stacking(
            global.get_window_actors()
                .map(actor => actor.metaWindow)
                .filter(window => window !== null));
        const index = windows.indexOf(this._metaWindow);
        if (index < 0)
            return [];

        const activeWorkspace = global.workspace_manager.get_active_workspace();

        return windows.slice(index + 1).filter(window => {
            if (window === this._metaWindow ||
                window.minimized ||
                !window.showing_on_its_workspace() ||
                !window.located_on_workspace(activeWorkspace))
                return false;

            const type = window.get_window_type();
            return type !== Meta.WindowType.DESKTOP &&
                type !== Meta.WindowType.DOCK &&
                type !== Meta.WindowType.TOOLTIP;
        });
    }

    _rectIsOccluded(rect, windows) {
        return windows.some(window => {
            const other = window.get_frame_rect();
            return other.x < rect.x + rect.width &&
                other.x + other.width > rect.x &&
                other.y < rect.y + rect.height &&
                other.y + other.height > rect.y;
        });
    }

    _syncInputInteractivity() {
        if (this._destroyed || !this._inputActor || !this._leftInputActor)
            return;

        let windows;
        try {
            windows = this._getHigherWindows();
        } catch {
            // If stacking cannot be queried, keep input active.
            windows = [];
        }

        const rightX = this._inputActor.x;
        const rightY = this._inputActor.y;
        const leftX = this._leftInputActor.x;
        const leftY = this._leftInputActor.y;
        const rectFor = (actor, parentX, parentY) => ({
            x: parentX + actor.x,
            y: parentY + actor.y,
            width: actor.width,
            height: actor.height,
        });

        // A higher window only covers part of the mask. Disabling the whole
        // input layer would expose QQ's native buttons in the remaining
        // area, so disable only the individual hit targets it actually
        // covers.
        const buttonX = this._isLeft ? leftX : rightX;
        const buttonY = this._isLeft ? leftY : rightY;
        for (const button of this._inputButtons) {
            const reactive = button.visible &&
                !this._rectIsOccluded(
                    rectFor(button, buttonX, buttonY), windows);
            button.reactive = reactive;

            if (!reactive) {
                button.remove_style_pseudo_class('hover');
                button.remove_style_pseudo_class('active');
            }
        }

        this._dragActor.reactive = this._dragActor.visible &&
            !this._rectIsOccluded(
                rectFor(this._dragActor, rightX, rightY), windows);
        this._leftDragActor.reactive = this._leftDragActor.visible &&
            !this._rectIsOccluded(
                rectFor(this._leftDragActor, leftX, leftY), windows);
    }

    syncVisibility() {
        if (this._destroyed || !this._visualContainer ||
            !this._controlsContainer)
            return;

        const onActiveWorkspace = this._metaWindow.is_on_all_workspaces() ||
            this._metaWindow.located_on_workspace(
                global.workspace_manager.get_active_workspace());

        // Keep the visual mask attached while the window actor is still
        // animating out (minimize fades/scales the actor itself). Hiding it
        // as soon as `minimized` flips exposes QQ's native titlebar buttons
        // for the duration of the minimize animation. The same applies while
        // closing: keep the mask visible until the window actor is gone.
        const visualVisible = this._closing ||
            (onActiveWorkspace &&
             !this._metaWindow.is_fullscreen() &&
             this._windowActor.visible &&
             !this._overviewActive);

        // Only invalidate in-flight samples when the sampled layer actually
        // changes visibility. syncVisibility() is also called for focus,
        // restack, and other events that do not affect the titlebar. Minimize
        // keeps the visual layer attached for the animation, so track
        // sampling visibility separately: a sample started before minimizing
        // must not be applied after the window is restored.
        const samplingVisible = visualVisible &&
            !this._closing &&
            !this._metaWindow.minimized;
        if (this._samplingVisible !== samplingVisible) {
            this._sampleGeneration++;
            this._samplingVisible = samplingVisible;
        }

        this._visualContainer.visible = visualVisible;
        this._actor.visible = visualVisible;
        this._controlsContainer.visible = visualVisible;
        this._controlsActor.visible = visualVisible;

        const inputVisible = visualVisible &&
            !this._closing &&
            !this._metaWindow.minimized &&
            !this._overviewActive;
        this._inputActor.visible = inputVisible;
        this._leftInputActor.visible = inputVisible && this._isLeft;

        if (!inputVisible) {
            this._clearInputState();
        } else {
            this._syncInputInteractivity();
            // Re-derive the visual hover from the real pointer position after
            // a minimize/restore, when St.Button may still report the state
            // it had before the window was hidden.
            this._syncHover();
        }

        if (visualVisible) {
            this.raise();
        }
    }

    setOverviewActive(active) {
        this._overviewActive = active;
        this.syncVisibility();
    }

    raise() {
        if (this._destroyed || !this._visualContainer ||
            !this._controlsContainer)
            return;

        // Raise the right cover first so the left controls stay on top if a
        // horizontal resize temporarily widens the cover across the window.
        for (const container of [this._visualContainer, this._controlsContainer]) {
            const parent = container.get_parent();
            if (!parent)
                continue;

            try {
                parent.set_child_above_sibling(container, null);
            } catch {
                // The surface or window actor may already be unmanaging.
            }
        }
    }

    destroy() {
        if (this._destroyed)
            return;

        this._destroyed = true;
        this._cancelResizeReset();

        if (this._dimSampleSource) {
            try {
                GLib.source_remove(this._dimSampleSource);
            } catch {
                // The source may already have been removed.
            }
            this._dimSampleSource = 0;
        }

        if (this._dimSamplePending) {
            try {
                GLib.source_remove(this._dimSamplePending);
            } catch {
                // The source may already have been removed.
            }
            this._dimSamplePending = 0;
        }

        for (const [object, id] of this._connections) {
            try {
                object.disconnect(id);
            } catch {
                // The object may already be destroyed.
            }
        }
        this._connections = [];

        if (this._surfaceSizeId && this._surfaceActor) {
            try {
                this._surfaceActor.disconnect(this._surfaceSizeId);
            } catch {
                // The surface may already be gone.
            }
            this._surfaceSizeId = 0;
        }

        for (const container of [this._visualContainer, this._controlsContainer]) {
            try {
                container.destroy();
            } catch {
                // The surface may already have destroyed its children.
            }
        }
        for (const actor of [this._inputActor, this._leftInputActor]) {
            try {
                actor.destroy();
            } catch {
                // The shell may already be shutting down.
            }
        }

        if (this.onDestroyed)
            this.onDestroyed();
    }
}

export default class QQWhiteSurLightsExtension extends Extension {
    enable() {
        // The screenshot API is asynchronous. Promisify it only after
        // enable() is called; Gio._promisify is idempotent, so repeated
        // enable/disable cycles are safe.
        Gio._promisify(Shell.Screenshot, 'composite_to_stream');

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

        this._settingsConnections.push(
            this._settings.connect('changed::window-classes',
                () => this._rebuildOverlays()),
            this._settings.connect('changed::controls-position',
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

    _controlsSide() {
        const value = this._settings?.get_string('controls-position');
        return value === 'right' ? 'right' : 'left';
    }

    _trackWindow(metaWindow) {
        if (!metaWindow || this._overlays.has(metaWindow))
            return;

        if (!this._isTargetWindow(metaWindow))
            return;

        try {
            const overlay = new TrafficLightOverlay(
                metaWindow, this._controlsSide());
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
        // QQ's profile card and other transient popups are not windows that
        // should get traffic-light controls. The profile card is a toolbar
        // window titled "资料卡"; skip it before matching the QQ class.
        try {
            const type = metaWindow.get_window_type();
            if (type === Meta.WindowType.TOOLBAR ||
                type === Meta.WindowType.MENU ||
                type === Meta.WindowType.POPUP_MENU ||
                type === Meta.WindowType.DROPDOWN_MENU ||
                type === Meta.WindowType.TOOLTIP)
                return false;
        } catch {
            // Some window types may not be available on older Meta versions.
        }

        const title = metaWindow.get_title() || '';
        if (/资料卡|个人资料|profile\s*card/i.test(title))
            return false;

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
