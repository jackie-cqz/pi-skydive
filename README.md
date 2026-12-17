# Pi Skydive

Pi 的 macOS 桌面操作扩展。模型可以在生成后续指令时派发首条完整动作。每次写入都由本机助手重新核对目标，并读取界面结果。支持逐步、整段、流式三种方式，默认本地预览。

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
