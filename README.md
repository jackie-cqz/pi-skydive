# Pi Skydive

[扩展实机记录](docs/verification/acceptance-live.md)覆盖临时 Chrome 配置、文本编辑、Excel、三窗口对账、停止与故障，以及后端升级回退。[Pi 侧补测](docs/verification/acceptance-resumed.md)覆盖访达、实窗留存、前后台输入、单窗 OCR、应用启动和取消。[逐项状态](docs/verification/v2-checklist.md)区分测试入口与日常可用范围。

Pi 的 macOS 桌面操作扩展。模型可以在生成后续指令时派发首条完整动作。每次写入都由本机助手重新核对目标，并读取界面结果。支持逐步、整段、流式三种方式。

## 在日常 Pi 里使用

打开一个新的 Pi 交互会话，直接说“打开我的微信”或“麻烦把我的计算器调到前面来”。普通对话由 Pi 当前模型理解，可能联网和计费。查看[直接打开应用的实测](docs/verification/direct-open.md)。保留本地命令 `/dive 观察 访达`、`/dive 识图 访达`。打开应用、列出应用和窗口时直接执行。读取和写入自动匹配唯一可用窗口，无需确认。多个窗口时可以给出完整标题。日常任务不弹出悬浮窗。详见 [日常操作与边界](docs/daily.md)和[实机结果](docs/verification/daily.json)。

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
