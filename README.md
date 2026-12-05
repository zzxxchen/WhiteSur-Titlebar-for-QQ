# WhiteSur Traffic Lights for QQ

A standalone GNOME Shell extension that adds WhiteSur-style traffic-light window controls to QQ, without modifying QQ or injecting code.

一个 GNOME Shell 扩展：在 QQ 窗口右上角绘制 WhiteSur 风格交通灯按钮。它不修改 QQ、不注入任何代码；三个圆点覆盖在窗口右上角，点击分别执行最小化、最大化/还原、关闭。

![Screenshot](screenshot.png)

## 环境

- Ubuntu 26.04 / GNOME Shell 50
- QQ Linux 版（窗口类名默认匹配 `QQ`、`linuxqq`）
- 仅测试了 Wayland 会话；X11 理论上也可用

## 安装

- 仓库：https://github.com/zzxxchen/WhiteSur-Traffic-Lights-for-QQ
- UUID：`whitesur-traffic-lights-for-qq@zzxxchen.github.io`

```bash
cd ~/GitHub/qq-whitesur-lights
./install.sh
```

安装脚本会把扩展复制到用户扩展目录，并把 UUID 加入 `enabled-extensions`。

当前正在运行的 GNOME Shell 不会热加载新安装的扩展，所以**必须注销并重新登录一次**。重新登录后扩展会自动启用，不需要再手动打开开关。

## 校准

打开 QQ，正常情况下三个圆点应该正好盖住右上角的三个窗口按钮。

如果位置不对：

1. 打开扩展设置
2. 调整“圆点直径”“圆点间距”“右侧边距”“顶部边距”
3. 每次调整后圆点会立即移动

默认值：

- 按钮热区 `24px × 24px`
- 圆点直径 `16px`
- 圆点间距 `8px`（中心距 24px，和 WhiteSur 参考项目一致）
- 右侧边距 `12px`
- 顶部边距 `11px`
- 遮罩宽度 `150px`（会盖住窄栏/经典模式切换；想保留可调到 `108px`），输入层高度 `48px`，圆角半径 `12px`，遮罩边缘内缩 `1px`；遮罩颜色按浅色/夜间模式和窗口类型固定：浅色主窗口 `#f2f2f2`、浅色设置面板 `#f5f5f5`、夜间主窗口 `#595959`、夜间设置面板 `#111111`、图片查看器 `#131313`（始终暗色）；登录窗口使用 QQ 登录页的浅紫/深紫固定色。颜色值固定，只用 QQ 窗口自身标题栏的一小块像素判断是否被压暗，不读取壁纸或屏幕其他内容
- 图片查看器单独使用 `110×32px` 的遮罩，贴齐它 `32px` 高的原生标题栏；三个圆点距顶部和右侧各 `8px`，不会盖住下面的图片
- 顺序：黄、绿、红
- 状态：正常彩色、悬停/按下显示符号、窗口失焦变灰、深色模式失焦使用深灰变体（标题栏偏亮时自动改用更浅的灰色，避免和 QQ 灰色标题栏混在一起）
- 只有检测到 QQ 自己把窗口压暗（例如“邀请加群”模态弹窗）时，遮罩才同步变成约半亮度的灰色（浅色主窗口 `#797979`、夜间主窗口 `#2c2c2c`，面板/图片查看器同理）；普通失焦只让圆点变灰，遮罩保持正常颜色，不会误把亮色标题栏变成灰条
- 登录窗口只显示红色关闭按钮，最小化和最大化按钮自动隐藏；可视遮罩缩到 `32px`，不裁切左侧原生菜单按钮的 hover 背景；透明关闭热区扩大到 `44×48px`，完整盖住原生关闭按钮的 hover 区域和窗口右边缘
- 悬停和点击由一层透明输入层接管，不会再弹出 QQ 原生的“最小化/最大化/关闭”提示；输入层高度覆盖原按钮的整块 hover 区域
- 只有圆点左侧的空白标题栏可以按住拖动窗口；三个按钮及其附近区域不参与拖动，按钮点击不会被抢走。拖动通过 `Meta.Window.begin_grab_op()` 交给 Mutter 原生处理，支持贴边、跨屏和最大化拖拽还原

样式和 SVG 状态素材来自 `zzxxchen/obsidian-whitesur-titlebuttons` 项目（MIT License）：https://github.com/zzxxchen/obsidian-whitesur-titlebuttons

## 原理

扩展通过 `Meta.Window.get_frame_rect()` 获取 QQ 窗口位置。视觉层作为 QQ X11 surface actor 的子 actor，用 `Clutter.AlignConstraint` 对齐到 surface 右边缘。surface 的尺寸和纹理一起变化，所以上下缩放不会闪；透明输入层仍放在 `Main.uiGroup` 中，用来拦截原生按钮的 hover 和点击。

标题栏颜色按窗口类型写死：主窗口、设置面板/轻量窗口、登录窗口、图片查看器分别使用不同的固定颜色。设置面板通过 `Meta.Window.get_min_size()`（QQ 设置窗口没有最小尺寸限制，主窗口最小 820×580）和窗口标题识别；图片查看器通过标题“图片查看器”（兼容 `Image Viewer`）识别，始终使用暗色遮罩。不截屏；只读取 QQ 窗口自身标题栏的一小块纹理，用来判断 QQ 是否把它压暗。

QQ 的进程、文件、签名和内存都看不到这个扩展。

## 缩放时加长遮罩

左右拖动缩放时，扩展会把遮罩向左侧临时延伸 `resize-extra-width` 像素（默认 `240`）。覆盖层的布局可能比 QQ 的 surface 晚一帧；加长后，即使原生按钮向左移动，也仍然落在遮罩里。

- 只在 `grab-op-begin`/`grab-op-end` 之间的水平缩放期间生效，静止时标题栏不变
- `resize-extra-width` 设为 `0` 可关闭
- `resize-extra-right` 默认 `0`；如果向右拖动仍闪，可临时设为 `20`–`40` 测试，但遮罩会短暂画出窗口右边缘

无需注销即可调整：

```bash
gsettings --schemadir ~/.local/share/gnome-shell/extensions/whitesur-traffic-lights-for-qq@zzxxchen.github.io/schemas \
  set org.gnome.shell.extensions.qq-whitesur-lights resize-extra-width 300
```

## 卸载

```bash
cd ~/GitHub/qq-whitesur-lights
./uninstall.sh
```

## 限制

- 只适用于 GNOME Shell 50
- 它是窗口覆盖层，不是 QQ 插件
- QQ 如果改变标题栏布局，需要微调边距
- 扩展不会隐藏 QQ 标题栏里的天气/小程序等其他按钮
- 已在 GNOME Shell 50.1 + QQ 3.2.31 的登录窗口上验证；登录窗口和主窗口使用同一套窗口控制区域

## 许可证与署名

MIT License，见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE)。

SVG 交通灯素材来自 [zzxxchen/obsidian-whitesur-titlebuttons](https://github.com/zzxxchen/obsidian-whitesur-titlebuttons)（MIT License）。WhiteSur 是 vinceliuice 的 GTK 主题，本扩展与其无隶属关系。QQ 是腾讯的商标，本扩展与腾讯无隶属关系。
