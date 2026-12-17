# 开发与测试

从仓库根目录运行命令。先跑离线回归，确认执行和停止逻辑。需要检查真实窗口时，再选择对应的实机测试。

## 离线回归

```sh
npm test
npm run test:v3
npm run bench:v3
npm run test:v3:faults
```

这些命令使用模拟窗口和模型事件。回放按相同种子比较逐步冷启动、逐步复用、整段规划和流式规划。故障测试检查停止后是否还有新动作，以及迟到结果是否干扰后续请求。

要检查一轮内的两段任务，可加入 E 组。若需验证 Pi 注册、V2 兼容和重载逻辑，另需 Pi 1.4.0 和 Python 3。

```sh
node bench/v3/replay.mjs --groups A,B,C,D,E --seed 812
npm run check:pi
npm run test:v2
npm run test:reload
```

[测试样本](../../tests/fixtures/)只供离线断言使用。读取样本通过的测试不能替代在当前机器上的实机验证。依赖旧 Git 对象或本地日志的历史复算脚本不属于默认测试。

## 本机窗口验证

先按[安装说明](../../docs/setup.md)准备好完整后端。请在已解锁的 Mac 上串行运行，确保测试窗口可见。命令会创建临时窗口，可能改变输入焦点。

```sh
npm run build:bench
sh scripts/build-bench.sh --recovery
node bench/v3/native.mjs --native
node bench/v3/recovery.mjs --native
node bench/v3/receipts.mjs --native
```

原生测试会检查接收端实际变化、窗口短暂隐藏后的回读和模拟提交回执。Chrome 用例另需安装 Google Chrome，使用独立临时配置和本机回环页面。以下三条命令分别检查冷启动、复用和合并规划，不调用云模型。

```sh
node bench/v3/daily.mjs --native --step --cold
node bench/v3/daily.mjs --native --step
node bench/v3/daily.mjs --native
```

## 真实模型验证

以下测试通过已注册的 Pi 扩展运行。需要配置 DeepSeek V4 Flash，测试指令和合成窗口文字会发送给模型提供方，可能产生费用。审计扩展会限制目标窗口、字段和动作。测试结束后检查工具结果和接收端记录是否一致。

```sh
node bench/v3/daily.mjs --native --paid-deepseek
node bench/v3/daily.mjs --native --draft --paid-deepseek
```

## 资源与退出

```sh
sh scripts/build-resource.sh
node bench/v3/orphan.mjs --native
node bench/v3/resources.mjs --native 1
python3 -B bench/v3/pi-soak.py --native --local-ocr 100
```

退出测试只终止测试程序自己创建的宿主。资源测试会读取样本窗口图像并在本机执行 OCR。连续运行时请让样本窗口保留在前台。

## 打包

`sh scripts/check-package.sh` 需要本地固定版本的后端源码、Pi 和 macOS 开发工具。脚本会在临时目录内测试安装、加载和移除。发行包写入 `dist/v3/`。请勿将整个 `dist/`、原生构建缓存、模型配置或终端日志加入版本库。
