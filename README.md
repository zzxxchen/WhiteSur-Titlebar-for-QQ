# QQ WhiteSur 交通灯

一个 GNOME Shell 扩展：在 QQ 窗口右上角绘制 WhiteSur 风格交通灯按钮。

它**不修改 QQ、不加载 LiteLoader、不注入任何代码**。扩展把三个圆点画在窗口上方，并接管点击：最小化、最大化/还原、关闭直接调用窗口管理器。

## 环境

- Ubuntu 26.04 / GNOME Shell 50
- QQ Linux 版（窗口类名默认匹配 `QQ`、`linuxqq`）
- 仅测试了 Wayland 会话；X11 理论上也可用

## 安装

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
- 遮罩宽度 `150px`（会盖住窄栏/经典模式切换；想保留可调到 `108px`），输入层高度 `48px`，圆角半径 `12px`，遮罩边缘内缩 `1px`；遮罩颜色按浅色/夜间模式和窗口类型固定：浅色主窗口 `#f2f2f2`、浅色设置面板 `#f5f5f5`、夜间主窗口 `#595959`、夜间设置面板 `#111111`；登录窗口使用 QQ 登录页的浅紫/深紫固定色，不做运行时取色
- 顺序：黄、绿、红
- 状态：正常彩色、悬停/按下显示符号、窗口失焦变灰、深色模式失焦使用深灰变体（标题栏偏亮时自动改用更浅的灰色，避免和 QQ 灰色标题栏混在一起）
- 登录窗口只显示红色关闭按钮，最小化和最大化按钮自动隐藏；可视遮罩缩到 `32px`，不裁切左侧原生菜单按钮的 hover 背景；透明关闭热区扩大到 `44×48px`，完整盖住原生关闭按钮的 hover 区域和窗口右边缘
- 悬停和点击由一层透明输入层接管，不会再弹出 QQ 原生的“最小化/最大化/关闭”提示；输入层高度覆盖原按钮的整块 hover 区域

样式和 SVG 状态素材参考了 `obsidian-whitesur-titlebuttons` 项目（MIT License）。

## 原理

扩展通过 `Meta.Window.get_frame_rect()` 获取 QQ 窗口位置。交通灯圆点仍由 `global.windowGroup` 里的覆盖层绘制；同时在 QQ 的 X11 surface actor 上挂一个 `Shell.GLSLEffect` 遮罩 shader，用纹理归一化坐标在右上角填充标题栏颜色。这样即使左右缩放时覆盖层慢一帧，原生按钮也已经被 shader 盖住，不会再闪出来。透明输入层仍放在 `Main.uiGroup` 中，用来拦截原生按钮的 hover 和点击。

标题栏颜色按窗口类型写死：主窗口、设置面板/轻量窗口、登录窗口分别使用不同的固定颜色。设置面板通过 `Meta.Window.get_min_size()`（QQ 设置窗口没有最小尺寸限制，主窗口最小 820×580）和窗口标题识别，不做截图取色。

Rounded Window Corners Reborn 在 X11 下把圆角 shader 加在窗口 actor 的第一个子 actor（QQ 的 surface）上。本扩展的遮罩 shader 也挂在同一个 surface 上，但只覆盖右侧 12% 宽度、顶部 12–39px 的区域，避开圆角和 1px 边框。

QQ 的进程、文件、签名和内存都看不到这个扩展。

## 清理旧的 LiteLoader（可选）

当前 `/opt/QQ/resources/app/package.json` 的 `main` 已经指向原版入口，下面这个文件只是残留：

```bash
sudo mv /opt/QQ/resources/app/app_launcher/LiteLoader.js \
        /opt/QQ/resources/app/app_launcher/LiteLoader.js.bak
```

如果确认不再需要，也可以直接删除。这个操作不影响本扩展。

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
