# 开发与测试

从仓库根目录运行命令。先跑离线回归，确认执行和停止逻辑。需要检查真实窗口时，再选择对应的实机测试。

## 0.16 多窗口与跨应用评测

运行 `npm test` 可离线检查窗口选择、重复观察、评测隔离与统计。运行下列实机命令需要已安装的本机助手与辅助功能权限。前两条准备并检查自建双窗口。第三条额外启动一次日常 Pi，调用付费 DeepSeek V4 Flash。在两种路径上，窗口接收端都会独立核对写入次数。

```sh
sh scripts/build-bench.sh --recovery
npm run test:windows:local
node bench/v3/assessment/pair.mjs --paid-deepseek
```

### 准备和执行

`npm run bench:assess -- --prepare` 只在新的临时目录生成评测计划和合成文件，不打开应用或调用模型。默认固定随机种子 150931，每批文件名包含独立标识。10 个应用各 5 条指令，每条 3 轮。可以在准备时用 `--apps text preview --rounds 1` 缩小范围，或用 `--seed` 更换样本。以下示例中的目录需要替换为命令打印的实际路径。

```sh
npm run --silent bench:assess -- --prepare
RUN="/path/to/skydive-assess-directory"
npm run --silent bench:assess -- --report "$RUN"
```

下一条命令会占用真实前台并产生模型费用。启动前检查计划，保持桌面解锁并暂时停止操作。访达、预览、Safari、Chrome、VS Code 和文本编辑使用合成文件。备忘录可聚焦搜索框，日历可切换视图。微信、网易云音乐仅激活和查看控件。建议使用隔离的测试账户。测试会保留已打开的文件和窗口，便于排查。日常 Pi 加载专用审计扩展，只向模型提供测试指令、允许的文字、控件属性和状态，不提供截图。

```sh
npm run bench:assess -- --run-dir "$RUN" --paid-deepseek
```

每条指令使用新的临时终端，完成 `/reload` 后只发送一次原话。控制台逐次显示模型 Token 和工具耗时。每条最多 12 次工具调用、90 秒。需要暂停时，在目录中创建空文件 `STOP`。检查当前状态后移走该文件，再执行同一条命令。已落盘的轮次会跳过。进程意外退出留下 `.live` 时不会重放，请先排查该轮，必要时另建一批。计划、执行器、评测脚本或样本校验失败时也会停止。

### 统计口径

```sh
npm run --silent bench:assess -- --report "$RUN" --baseline "/path/to/previous-run"
```

- `all` 统计已结束的轮次。首次成功指每条任务第 1 轮通过，全部成功指同一任务所有计划轮次通过。未运行或中断中的记录单独列出。后续轮次沿用同批打开的窗口，可能已有所需状态，未写入即成功的动作任务单列在 `noWriteSuccess`。
- P50 取中位数，P95 取最近秩，单位为毫秒。计时包含模型和工具，排除启动及重载。Token 按每次模型响应的 totalTokens 求和，缺失次数另报。按应用和任务类型分别汇总。审计拦截计入失败，另列拦截原因、扩展路径、窗口歧义和重复观察。
- 对照按应用、轮次和题号配对，另列双方都成功和双方均未遇到窗口歧义的子集。任务、答案、模型、种子或轮数不同则拒绝配对。检查 `sameHarness` 判断评测程序是否一致。历史记录可用 `plan.json` 与 `events.json` 回放。旧版个人联系人和播放任务已经换成只读任务，新旧整套成绩不能直接比较。

## 原生 Computer Use 基础测试

`npm run test:computer-use` 运行离线测试。已准备好助手和本机权限后，运行 `npm run build:general`、`npm run build:vision` 和 `npm run test:computer-use:local`，在新建表单中核对八个工具和一次真实写入。

以下命令使用已安装的日常 Pi 扩展和付费 DeepSeek V4 Flash。测试程序只允许操作新建的 SkydiveLab。前两项是无声播放器，中间两项是表单，最后两项要求展开目录、选中条目并读出随机生成的修改时间。后两项需要已授权的 Pi Skydive State。请让样本保持前台。每次使用新的临时终端和一次自然语言请求，计时从请求开始到模型结束，排除启动和 `/reload`。验收同时检查工具回读和样本的内部事件。其他 V3 规划对照使用兼容模式。

```sh
node bench/v3/computer-use.mjs --paid-deepseek playing playing2 edit edit2 closed closed2
```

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

## 执行性能对照

`npm run bench:v3:execution` 在同一进程中依次运行两种配置，默认对照本版本固定回读延迟、关闭索引和试点时的表现。每组先预热一对，再交替先后顺序跑 7 对。也可指定可信的基线源码目录和对照次数。下面的命令用独立目录读取 0.12.0 的执行器，保留当前工作区。

```sh
base=$(mktemp -d)
git archive f23d321 | tar -xf - -C "$base"
npm run --silent bench:v3:execution -- "$base" 20
```

每轮从首次观察计时到工具返回，输出毫秒计的 P50、P95、各次完整观察数和 P50 降幅。脚本断言四项写入的顺序、最终值、核验数、未知数、进程检查次数和模型请求次数。千节点和百节点组使用合成静态文本，关掉等待，测量执行器开销。七节点组保留默认延迟。仅 `profile: true` 组在新版开启两项 Direct 试点，模拟已校验的接收端。

`reads` 只计 `observe_ui`，不含枚举窗口、查询进程和写入响应自带的快照。普通七节点组在新版使用自适应等待，仍需 11 次完整观察。稳定四字段试点执行 7 次完整观察，包括首次观察、进入任务复查、逐项独立回读 4 次、最后单独复查 1 次。模拟数据无法反映真实桌面的辅助功能读取延迟和模型生成时间。

## 扩展回放

```sh
npm run bench:v3
npm run test:v3:matrix
```

F 组用直接规划，单字段保留逐步执行。E 组的重复运行复核同一条消息。混合动作矩阵在模拟接收端比较整批和流式，固定种子变化布局与初值，另做 100 次取消和 80 次故障。该结果不能推算付费模型速度或真实应用的成功率。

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

## 本地混合规划

准备好下文的草稿程序和数字状态助手后，可运行以下原生检查。执行器不提供模型接口，检查接收端的真实操作、最终状态和内部请求次数。切换到 `--paid-deepseek` 后外层 Pi 会实际调用模型。

```sh
node bench/v3/accept.mjs fold local --native
node bench/v3/accept.mjs ready local --native
node bench/v3/accept.mjs satisfied local --native
node bench/v3/accept.mjs ambiguous local --native
node bench/v3/accept.mjs prefs local --native
```

## 真实模型验证

以下测试通过已注册的 Pi 扩展运行。需要配置 DeepSeek V4 Flash，测试指令和合成窗口文字会发送给模型提供方，可能产生费用。审计扩展会限制目标窗口、字段和动作。测试结束后检查工具结果和接收端记录是否一致。

```sh
node bench/v3/daily.mjs --native --paid-deepseek
node bench/v3/daily.mjs --native --draft --paid-deepseek
```

## 0.12 日常会话

先用 `sh scripts/build-bench.sh --recovery` 构建未登记专用配置的草稿程序。以下命令中 `--paid-deepseek` 会产生真实模型请求。测试只用临时窗口或独立 Chrome 回环网页，审计扩展只允许对应标题和工具调用。每次结束都检查接收端。只验证后端时，将 accept 的最后一个参数换为 `--native`，或去掉 daily 的付费标志。

```sh
node bench/v3/daily.mjs --native --direct --paid-deepseek
node bench/v3/daily.mjs --native --draft --direct --paid-deepseek
node bench/v3/accept.mjs fold batch --paid-deepseek
node bench/v3/accept.mjs ready stream --paid-deepseek
node bench/v3/accept.mjs satisfied batch --paid-deepseek
node bench/v3/accept.mjs ambiguous batch --paid-deepseek
node bench/v3/accept.mjs prefs batch --paid-deepseek
node bench/v3/accept.mjs pair transfer --paid-deepseek
```

`fold` 初始选项折叠，`ready` 已展开，`satisfied` 全部已满足，`ambiguous` 有两个相同选项，`prefs` 验证关闭提示并选择深色主题，`pair` 使用两个窗口。混合操作需要已授权的数字状态助手。只有在正确核对每个目标后才能判定成功。真实模型流式和整批效果需要另行配对评估。

### 实机配对

以下命令会计费。一次配对用相同构建、模型和目标。先运行两条构建命令，保持测试窗口可用，串行执行。输出只记录动作序号、结果、计数和时间。索引 0 是预热。为新测量选择新的文件名，保留失败样本。

```sh
npm run build:bench
sh scripts/build-bench.sh --recovery
python3 -B bench/v3/paid.py --native --paid-deepseek --groups C,D,F --counts 2,4,6 --start 1 --rounds 1 --output dist/fields.jsonl
node bench/v3/paired.mjs --paid-deepseek 2 dist/mixed.jsonl
node bench/v3/report.mjs dist/fields.jsonl dist/mixed.jsonl > dist/comparison.json
```

C、D、F 比较原整批、原流式和直接执行。G 使用外层模型逐个选择动作，H、I 使用自主整批与自主流式。测量进程加载同一扩展并附加数字计时器。上面的日常会话用例单独检查安装注册和重载。两类测试的结果要分别报告。混合组按奇偶索引交替折叠和展开，按种子打乱执行顺序。每一轮模型结束时间只与同轮首个接收事件比较。无结束事件、无接收事件、计时误差覆盖先后和缺失费用分别保留。

这组小样本只验证执行路径。扩大灰度前还要分别收集每类至少 30 组有效配对，检查错写、漏写和重复操作，核对成功率与置信区间，并验证中位时间改善及 p95 变化。较少的内层请求本身不能证明提速。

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

### 视觉输入与浮窗

```sh
npm run build:p7
python3 -B scripts/check-flow.py --visual-plan --paid-deepseek
```

此项使用真实前台指针和输入。在自建窗口上识别 Filter，输入测试数字，再从随机排列的相似项中选择 PINE。运行期间请保持自建窗口在前台，暂时不要使用鼠标和键盘。单窗截图留在本机，合成 OCR 文本和候选会交给 DeepSeek，可能计费。

## 0.14 通用入口

| 命令 | 验证内容 |
| --- | --- |
| `npm run bench:v3:general` | 内存接收器与回放规划。四族各 30 个正例，两种模式，另测 100 次停止、80 次故障 |
| `node bench/v3/general-coverage.mjs /path/to/0.13.0` | 对照本机解包的旧源码，统计首次观察给出的连续操作入口。旧版单步能力另计 |
| `node bench/v3/general-model.mjs --paid-deepseek 30` | 真实 Pi 模型与内存接收器。独立留出布局每族 30 条，batch 与 stream 各一组。限官方 DeepSeek V4 Flash，可能计费 |
| `npm run build:general` | 构建一次性 AppKit 样本，不覆盖已授权的助手 |
| `node bench/v3/general-native.mjs batch closed page edit form menu media` | 回放规划与真实原生窗口。需要辅助功能、录屏及已解锁的前台 |
| `node bench/v3/general-daily.mjs --paid-deepseek default closed edit selected duplicate` | 从已安装的 Pi 交互入口重载并发送一条自然语言指令。每例一个临时会话，外层模型和内部规划都可能计费 |
| `node bench/v3/general-daily.mjs --paid-deepseek batch closed edit --measure` | 加载同一扩展并挂接数值时钟。另跑 stream 配对。step 只接受 closed、open、edit 的受控动作 |
| `node bench/v3/general-report.mjs batch.jsonl stream.jsonl` | 汇总上一行重定向保存的输出。按构建、布局和出现顺序配对。实际动作、接收时钟与模型正常完成必须可对应 |

只在获得相应授权后运行付费和实机命令。page、menu、media 和 playing 会占用前台。后缀 2 改变布局或目标。样本没有提交、发消息和外部播放能力。保留全部失败和未知费用，模拟接收时间、真实窗口时间与实际发送请求数分开统计。stream 主动截流时可能缺少用量和结束时间，这些轮次不计入有效重叠的分母。
