# Pi Skydive

[扩展实机记录](docs/verification/acceptance-live.md)覆盖临时 Chrome 配置、文本编辑、Excel、三窗口对账、停止与故障，以及后端升级回退。[Pi 侧补测](docs/verification/acceptance-resumed.md)覆盖访达、实窗留存、前后台输入、单窗 OCR、应用启动和取消。[逐项状态](docs/verification/v2-checklist.md)区分测试入口与日常可用范围。

Pi 的 macOS 桌面操作扩展。模型可以在生成后续指令时派发首条完整动作。每次写入都由本机助手重新核对目标，并读取界面结果。支持逐步、整段、流式三种方式。

## 在日常 Pi 里使用

0.8.1 默认使用 V3。新开 Pi 交互会话或输入 `/reload` 后，直接描述目标。Pi 当前模型可以观察目标窗口、识别控件和文字、逐步操作并根据回读调整计划。支持窗口选择、动态表单、点击、输入、按键、滚动及拖拽。没有逐步确认或悬浮面板。可在 Pi 终端按 Ctrl+Shift+X 停止。

0.8.1 增加了[运行中应用的窗口恢复和停止原因诊断](docs/verification/081.md)。从旧源码升级时运行 `npm run build:system`。本机工作区已构建完成。

0.8.0 支持自绘输入框的闪烁光标、同进程独立浮窗和局部像素复核。见[日常会话验证](docs/verification/080.md)。从旧源码更新时需运行一次 `npm run build:vision`，本机工作区已完成构建。升级后用 `/dive-doctor v3` 核对代码指纹。动态内容刷新时会重新定位原目标。没有进展的重试会自动结束当前轮次。详见[热加载、动态定位与自动停止实测](docs/verification/070.md)。

使用云模型时，真实窗口标题、字段值和 OCR 文字可能发往提供方。默认不外发图像。只在本机检查可用 `/dive 观察 访达` 和 `/dive 识图 访达`。详见[日常使用和隐私说明](docs/daily.md)及[真实模型与画布测试](docs/verification/flow.md)。

## V2 桌面执行器

[新版方案](Pi-Skydive-v2.html)在现有 Pi 扩展中增加了窗口观察、动态规划与结果核验。0.5.0 支持按任务启动隔离后端，核验所选窗口的受限操作。[P6 已在隔离 Pi 中通过真实后端只读验证](docs/v2.md#p6-实机验证)。[P7 已通过自建表单实机验证](docs/verification/p7-live.md)，包含中文口语理解、动态控件识别、真实填写与预览点击。原有表单和计算器路径保持独立。

```sh
npm run preview:v2 -- "打开我底下栏的微信"
npm run demo:v2
npm run test:v2
```

这三条命令依次预览中文目标、演示七类合成任务和异常停止、使用隔离的本地 Pi 终端测试工具调度。均不访问真实桌面或付费模型。详见 [V2 使用、验证和剩余条件](docs/v2.md)。

## 快速体验

需要 Pi 1.4.0。已安装时直接启动新的 Pi 会话。尚未安装时，可在仓库根目录临时加载扩展。

```sh
pi -e ./extensions/pi-dive.ts
```

输入 `/dive form` 或 `/dive 7+2`，选择第一项「本地预览」。无需配置模型或授予辅助功能权限。需要真实执行时请阅读 [安装、权限及使用说明](docs/runtime.md)。已实机验证自建双字段样本和受限的系统计算器，详情见 [验证报告](docs/verification.md)。

## P5 多应用执行器（离线验证阶段）

在新 Pi 会话中输入 `/dive-desktop apps` 查看 15 个应用配置和 1 个通用配置。输入 `/dive-desktop finder 选择 "项目草稿"`，默认只预览计划。两者都不访问真实应用。

要看多步操作与回读，在仓库根目录运行 `npm run demo:desktop`。该演示使用合成控件和 Swift 执行引擎，不需要辅助功能权限。真实应用兼容性尚未验证。详见 [P5 用法与范围](docs/p5.md)。

## 开发

```sh
npm test
npm run check:pi
npm run check:tui
npm run test:desktop
npm run test:swift
npm run test:faults
npm run bench
```

以上命令不调用付费模型。终端回归使用 Python 3 标准库。Swift 测试需要 macOS、Swift 编译器和本机 Unix socket。真实窗口测试和会计费的对照评测由单独命令启动。

- [交接文档](HANDOFF.md) 记录项目边界、当前状态和待验证项。
- [P1 原生验证](docs/p1-results.md) 和 [P0 可行性验证](docs/p0-results.md) 保留此前的实验记录。
- [最初的交互式设计方案](Pi-Skydive.html) 可离线浏览，网页中的模拟时间线仅用于说明设计。
