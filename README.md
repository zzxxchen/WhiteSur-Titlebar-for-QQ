# WhiteSur Titlebar for QQ

A standalone GNOME Shell extension that adds WhiteSur-style traffic-light window controls to QQ, without modifying QQ or injecting code.

一个 GNOME Shell 扩展：在 QQ 窗口左上角绘制 WhiteSur 风格交通灯按钮。它不修改 QQ、不注入任何代码；三个圆点按关闭、最小化、最大化/还原的顺序放在窗口左上角，右侧 QQ 原生的标题栏按钮用同色遮罩盖住。

![WhiteSur Titlebar for QQ](screenshot.png)

## 环境

- Ubuntu 26.04 / GNOME Shell 50
- QQ Linux 版（窗口类名默认匹配 `QQ`、`linuxqq`）
- 仅测试了 Wayland 会话；X11 理论上也可用

## 安装

- 仓库：https://github.com/zzxxchen/WhiteSur-Titlebar-for-QQ
- UUID：`whitesur-titlebar-for-qq@zzxxchen.github.io`

```bash
git clone https://github.com/zzxxchen/WhiteSur-Titlebar-for-QQ.git
cd WhiteSur-Titlebar-for-QQ
./install.sh
```

安装脚本会把扩展复制到用户扩展目录，并把 UUID 加入 `enabled-extensions`。

当前正在运行的 GNOME Shell 不会热加载新安装的扩展，所以**必须注销并重新登录一次**。重新登录后扩展会自动启用，不需要再手动打开开关。

## 原理

扩展通过 `Meta.Window.get_frame_rect()` 获取 QQ 窗口位置。左侧红绿灯视觉层作为 QQ X11 surface actor 的子 actor，用 `Clutter.AlignConstraint` 对齐到 surface 左边缘；右侧覆盖原生按钮的遮罩则对齐到右边缘。surface 的尺寸和纹理一起变化，所以上下缩放不会闪；透明输入层仍放在 `Main.uiGroup` 中，左侧层拦截交通灯点击和拖动，右侧层拦截原生按钮的 hover 和点击。

标题栏颜色按窗口类型写死：主窗口、设置面板/轻量窗口、登录窗口、图片查看器分别使用不同的固定颜色；左右两侧遮罩使用与标题栏相同的背景色，左侧加宽到 256px，连 QQ 左上角的头像、昵称和“编辑个性签名”一起盖住，右侧用来盖住 QQ 原生按钮。“关于 QQ”窗口两侧遮罩完全透明，让 QQ 自己的紫色渐变背景直接透出，并且左侧只保留关闭和最小化按钮，两个圆点沿用普通窗口的 24px 间距；QQ 原生最小化和关闭图标露出的位置分别用从标题栏采样的同色小块盖住，遮罩其余部分仍然透明。设置面板通过 `Meta.Window.get_min_size()`（QQ 设置窗口没有最小尺寸限制，主窗口最小 820×580）和窗口标题识别；登录窗口通过 640×424 尺寸识别；“关于 QQ”窗口通过标题“关于”（兼容 `关于QQ`、`About QQ`）识别；图片查看器通过标题“图片查看器”（兼容 `Image Viewer`）识别，始终使用暗色遮罩。登录窗口不做压暗采样；“关于 QQ”窗口只采样原生最小化/关闭图标上方的背景色，不做压暗判断；其他窗口只读取 QQ 窗口自身标题栏的一小块纹理，用来判断 QQ 是否把它压暗，不截屏。

QQ 的进程、文件、签名和内存都看不到这个扩展。

## 卸载

```bash
cd WhiteSur-Titlebar-for-QQ
./uninstall.sh
```

## 限制

- 只适用于 GNOME Shell 50
- 它是窗口覆盖层，不是 QQ 插件
- QQ 如果改变标题栏布局，可能需要更新扩展
- 扩展不会隐藏 QQ 标题栏里的天气/小程序等其他按钮
- 左上角的交通灯会覆盖 QQ 标题栏左上角原本的内容
- 已在 GNOME Shell 50.1 + QQ 3.2.31 的登录窗口上验证；登录窗口和主窗口使用同一套窗口控制区域

## 许可证与署名

扩展代码和 SVG 素材均使用 MIT License，见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE)。

SVG 交通灯素材来自 [vinceliuice/WhiteSur-gtk-theme](https://github.com/vinceliuice/WhiteSur-gtk-theme)（MIT License）。QQ 是腾讯的商标，本扩展与腾讯无隶属关系。
