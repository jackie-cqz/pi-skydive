# 安装与排障

## 选择运行方式

| 用途 | 需要准备 |
| --- | --- |
| 运行离线预览和模拟演示 | Node.js ≥ 22.15 和 npm |
| 在 Pi 中使用扩展和应用启动功能 | macOS、Swift 编译器、codesign、Pi 1.4.0 交互终端和可用模型 |
| 读取窗口、识别文字和操作控件 | 上述环境、固定版本的桌面后端、匹配的原生助手、可交互且已解锁的 macOS 桌面 |

在项目根目录检查环境。真实桌面入口目前按 Pi 1.4.0 的安装布局加载，单独把其他版本的 `pi` 放进 PATH 不能满足这个要求。

```sh
node --version
pi --version
swiftc --version
command -v codesign
```

## 准备真实桌面后端

扩展会从本机加载 [pi-computer-use](https://github.com/injaneity/pi-computer-use/tree/4b8dbd7eaa13328ab1a8a4b55d0be0b077de7d62) 的 0.5.1 源码。使用源码仓库时，可将依赖安装到项目下的独立目录，跳过上游自动安装脚本。

```sh
mkdir -p dist/p6
npm install --prefix ./dist/p6 --ignore-scripts --legacy-peer-deps --no-audit --no-fund @injaneity/pi-computer-use@0.5.1
```

这一步需要网络，只准备后端代码。通过 `scripts/check-package.sh` 构建的发行包已包含该后端源码及其许可证，加载时优先使用 `vendor/pi-computer-use/`。

完整的桌面执行还依赖以下两个文件。

- Pi 隔离进程入口位于 `~/.pi/agent/install/releases/1.4.0/node_modules/.bin/pi`。
- 助手位于 `~/Applications/Pi Skydive/pi-computer-use.app`，可执行文件为 `Contents/MacOS/bridge`。

**当前仓库没有提供可在新机器上一键安装的匹配助手。** 扩展会核验助手签名和固定的 SHA-256。即使版本号相同，其他预编译或自行构建的二进制也可能无法通过校验。可参考[后端版本和校验值](../scripts/backend-pin.json)以及[运行时校验代码](../drivers/daily.mjs)。没有匹配的助手时，仍可使用离线演示和不依赖窗口读写的功能。

确认助手来源及校验值后，在「系统设置 → 隐私与安全性」中为该助手启用「辅助功能」和「屏幕与系统音频录制」。这是系统级权限，可以随时撤销。无需为离线演示开启权限。

## 注册、更新与移除

在准备长期保留的项目目录内执行以下命令。

```sh
sh scripts/install.sh install
```

脚本会编译并检查本地组件，随后调用 `pi install` 注册当前目录。它不会安装上面的独立桌面助手。更新源码后可再次运行此脚本。只修改扩展代码时，在已打开的 Pi 终端运行 `/reload`。

升级后运行 `npm run build:system` 更新应用定位助手。从 0.14 升级还需运行 `npm run build:vision`。然后在 Pi 执行 `/reload`。在 Pi 中运行 `/dive-doctor v3` 查看版本、运行指纹、组件和当前模式。默认显示“原生 Computer Use”。如果仍显示兼容规划模式，检查终端的 `PI_SKYDIVE_MODE`、`PI_SKYDIVE_GENERAL` 和 `PI_SKYDIVE_PLAN`。可用 `PI_SKYDIVE_MODE=native pi` 启动。避免同时全局加载同名桌面工具。助手的系统权限在执行时检查。建议先打开一个空白测试窗口做只读观察。

### 可选的数字状态检查

需要自动核对原生勾选、单选、行选择或展开状态时，安装脚本会生成 `native/.build/Pi Skydive State.app`。旧目录可单独运行 `npm run build:state`。在「系统设置 → 隐私与安全性 → 辅助功能」点「+」，按 ⌘⇧G 输入项目的 `native/.build/` 完整路径并选择这个应用。它只需要辅助功能权限。macOS 提供的权限覆盖整个系统，助手代码只读指定目标的数字状态。权限可独立撤销，不影响原后端的授权。

请用 `/dive-doctor v3` 检查。直接从终端启动包内可执行文件时，macOS 可能按终端进程的权限判断。安装脚本发现源码、校验值和签名未变时会保留原应用。重新编译后若系统不再信任新签名，请在对应的授权列表重新添加。

需要注销扩展时，在同一目录执行 `sh scripts/install.sh remove`，重启 Pi 或运行 `/reload`。该命令保留项目目录、独立助手和系统授权。

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| 找不到 `/dive-doctor` | 用 `pi list` 检查当前目录是否已注册，确认 Pi 版本后重载 |
| `daily_not_installed` | 检查 Pi 隔离进程、后端源码和助手路径 |
| `backend_drift` 或 `helper_changed` | 对照固定版本、文件校验值及签名检查安装来源 |
| `permission_missing` | 检查实际运行的助手是否拥有两项系统权限 |
| `window_offscreen` 或 `window_uncertain` | 恢复并显示目标窗口，按完整标题重新观察 |
| `unverified` | 先核对原窗口的实际内容。不要重复执行可能已经生效的输入或提交 |

更多命令见[日常使用指南](daily.md)。
