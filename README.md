# WhiteSur Traffic Lights for QQ

A standalone GNOME Shell extension that adds WhiteSur-style traffic-light window controls to QQ, without modifying QQ or injecting code.

一个 GNOME Shell 扩展：在 QQ 窗口右上角绘制 WhiteSur 风格交通灯按钮。它不修改 QQ、不注入任何代码；三个圆点覆盖在窗口右上角，点击分别执行最小化、最大化/还原、关闭。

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

## 功能

- 三个圆点顺序为黄、绿、红；悬停/按下显示符号，窗口失焦变灰，深色模式使用深灰变体。
- 只有检测到 QQ 自己把窗口压暗（例如“邀请加群”模态弹窗）时，遮罩才同步变成约半亮度的灰色；普通失焦只让圆点变灰，遮罩保持正常颜色。
- 登录窗口只显示红色关闭按钮，最小化和最大化按钮自动隐藏；透明关闭热区覆盖原生关闭按钮的 hover 区域。
- 悬停和点击由透明输入层接管，不会再弹出 QQ 原生的“最小化/最大化/关闭”提示。
- 只有圆点左侧的空白标题栏可以按住拖动窗口；三个按钮及其附近区域不参与拖动，按钮点击不会被抢走。拖动交给 Mutter 原生处理，支持贴边、跨屏和最大化拖拽还原。
- 图片查看器使用独立的暗色遮罩，不盖住下面的图片。
- 水平缩放时会临时加长遮罩，避免原生按钮闪现。

## 原理

扩展通过 `Meta.Window.get_frame_rect()` 获取 QQ 窗口位置。视觉层作为 QQ X11 surface actor 的子 actor，用 `Clutter.AlignConstraint` 对齐到 surface 右边缘。surface 的尺寸和纹理一起变化，所以上下缩放不会闪；透明输入层仍放在 `Main.uiGroup` 中，用来拦截原生按钮的 hover 和点击。

标题栏颜色按窗口类型写死：主窗口、设置面板/轻量窗口、登录窗口、图片查看器分别使用不同的固定颜色。设置面板通过 `Meta.Window.get_min_size()`（QQ 设置窗口没有最小尺寸限制，主窗口最小 820×580）和窗口标题识别；图片查看器通过标题“图片查看器”（兼容 `Image Viewer`）识别，始终使用暗色遮罩。不截屏；只读取 QQ 窗口自身标题栏的一小块纹理，用来判断 QQ 是否把它压暗。

QQ 的进程、文件、签名和内存都看不到这个扩展。

## 卸载

```bash
cd ~/GitHub/qq-whitesur-lights
./uninstall.sh
```

## 限制

- 只适用于 GNOME Shell 50
- 它是窗口覆盖层，不是 QQ 插件
- QQ 如果改变标题栏布局，可能需要更新扩展
- 扩展不会隐藏 QQ 标题栏里的天气/小程序等其他按钮
- 已在 GNOME Shell 50.1 + QQ 3.2.31 的登录窗口上验证；登录窗口和主窗口使用同一套窗口控制区域

## 许可证与署名

扩展代码使用 MIT License，见 [LICENSE](LICENSE)。

SVG 交通灯素材来自 [vinceliuice/WhiteSur-gtk-theme](https://github.com/vinceliuice/WhiteSur-gtk-theme)（GPL-3.0）。由于发布包包含这些 GPL-3.0 素材，发布包整体按 GPL-3.0 兼容方式分发；代码部分仍保留 MIT。WhiteSur 是 vinceliuice 的 GTK 主题，本扩展与其无隶属关系。QQ 是腾讯的商标，本扩展与腾讯无隶属关系。
