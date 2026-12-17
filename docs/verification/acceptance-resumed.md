# Pi 侧补充实机验证

2026-12-17 · macOS 27.2 arm64 · Pi 1.4.0 · pi-computer-use 0.5.1

[10 组结果和历史失败](acceptance-resumed.json) · [离线复查](../../tests/v2-resumed.test.mjs) · [原有实机结果](acceptance-live.md) · [V2 清单](v2-checklist.md)

本轮使用解锁的本机、已授权的 pi-computer-use 助手和隔离 Pi 测试入口。关闭会话保存、MCP 和外部模型。每组只允许固定样本。测试构建、独立原生接口及用户日常 Pi 的权限边界各自保留。模型口语理解与流式执行另见 [P7 表单记录](p7-live.md)。

## Pi 终端复测

真实 `dive_task` 只读调用连续三帧读到样本标记，写入数和返回图像数均为零。另在四个独立表单进程里复测 P7。正常路径完成两次填写、一次点击。重名、原值变更和取消三组都只写入第一项，后续点击为零。四组未核验写入均为零，记录位于 JSON 的 terminal 字段。

## 实测结果

| 分组 | 做了什么 | 通过依据 |
| --- | --- | --- |
| finder | 两个新建智能文件夹从空结果开始，填搜索词后生成样本。限定搜索范围，交叉核对窗口 ID、搜索词、辅助功能树和 Spotlight | 两个同名结果时选择 0 次。唯一结果稳定后用一次进程定向的方向键选中。Apple 事件独立核对完整路径和 23 字节大小，关闭两扇测试窗口 |
| retention | 拦截未授权直调，实际调用 8 个后端工具，写入并读回随机标记 | 活动会话分支、标准输出、错误输出及本次临时目录内 71 个文件没有检出标记。没有返回图像或发现图像文件 |
| background | 后台表单通过辅助功能设值两次、按预览一次。前台自建编辑器约每 20 毫秒采样 | 205 次采样未发现当前应用、焦点、选区、正文、指针位置或剪贴板变更计数变化。后台表单确认只触发一次。没有读取剪贴板内容 |
| canvas | 用 Pi 的窗口观察工具取得单窗图像，在本机定位圆形标记。通过 act_ui 点击、移动、设值、移动光标 | 子进程记录命中、移动、完整的 Sky27 和光标移动。点击为前台 HID，移动与方向键定向到进程，设值为 AX |
| pointer | 新建画布，按本次进程、窗口及快照绑定，显式调用固定版本的原生 platform.act | 自有窗口确认鼠标移动、从橙色拖到蓝色及滚轮事件。三次为前台 HID，原生回执均为 unknown，按接收端事件核验。该组未调用 act_ui |
| editing | 限定进程和焦点，逐键输入 52727，多行设值 Sky27 与 Blue42，Shift 加方向键 | 逐字符核对数字、两行内容及换行。光标在末尾时选中一个字符，原文没有改变 |
| vision | 自建进程用 ScreenCaptureKit 仅采集自己的窗口，纯图路径不读 AX 文本。Apple Vision 本地 OCR，按连通色块提取两个候选，生成内存 SVG | 2× 屏幕上 1040×704 和 1280×744 两种图像均识别 ORANGE 27。第三处缺失标记被列出。调整尺寸、移动和遮挡三种情况下，旧坐标均在 500 毫秒有效期内被拒绝。样本还验证了自行最小化和恢复 |
| lifecycle | 经 appGoal 和 presentApp 解析“打开 local.pi.skydive.canvas”，固定签名程序和路径，验证隐藏后显示、激活及冷启动 | 两轮分别核验两次状态变化，未知数为零。修复了 macOS 已解除隐藏但调用返回值不足以证明状态的问题。单次请求后只观察原进程，不重复派发 |
| voice | 拒绝草稿、宿主关闭管道、辅助功能按面板取消 | 两次面板退出码均为 0，输出均为 0 字节，拒绝时没有写入草稿。按钮路径返回 coordinate_unavailable，故只确认退出且无输出。未请求麦克风，也没有录音或转写 |
| panel | 正常关闭正式面板，在单独测试构建中调用可见停止按钮的 performClick，正式面板另测管道 EOF | 正常关闭没有触发取消。按钮和 EOF 各得到一次 READY → STOP、一次宿主取消，进程正常退出。没有模拟用户手动操作系统权限 |

## 仍需注意

- 上游的 worked 对逐键输入仅代表值发生变化。混合文本 Sky27 有一次实测长度为 6，未通过。相同内容通过整字段 setText 写入时长度为 5 且完全相等。以目标端实际内容为准。
- 访达按图标点击以及 Finder 原生设选命令均曾未选中。普通 act_ui 进程投递的拖拽、滚动也未通过接收端检查。替代路径各自在新样本重新测试，未知回执不会触发自动补发。停止面板经常被识别为低置信度对话框，外部点击在绑定前停止。
- 屏幕图像仅在本机内存中处理，无图像外发。记录中的 images 只统计后端返回的图像，不包括自有窗口内的 ScreenCaptureKit 调用。未测试外部视觉模型、跨显示器或不同硬件缩放比例。背景编辑器保持静态，未测用户同时持续打字。键盘长按和后端撤权时延仍无实机结论。
- 已检查的留存范围限本次隔离会话和临时目录。Pi 原始 JSON 事件仍可能带有参数与结果，详见[留存对照](pi-retention.md)。没有对网络出口或系统全部缓存做审计。
- DSH 对照按用户决定保留，四组正式运行数为 0/280。未扩大日常 Pi 写入权限。

## 复核

离线复查可运行 `node --test tests/v2-resumed.test.mjs`。实机复跑要求项目已安装 P6 并有对应的本机授权。下列命令分组执行，图像与前台输入需单独同意，前台测试期间应暂停键鼠操作。访达核验还依赖本机 Apple 事件权限。

```sh
npm run build:p7
sh scripts/build-system.sh
npm run test:p6
npm run test:p7
npm run test:p7:faults
sh scripts/build-voice.sh
sh scripts/build-acceptance.sh
python3 scripts/verify-live.py finder
python3 scripts/verify-live.py retention
python3 scripts/verify-live.py background
python3 scripts/verify-live.py voice
python3 scripts/verify-live.py panel
python3 scripts/verify-live.py lifecycle
python3 scripts/verify-live.py vision --allow-self-vision
python3 scripts/verify-live.py editing --allow-self-editing
python3 scripts/verify-live.py canvas --allow-self-canvas
python3 scripts/verify-live.py pointer --allow-self-pointer
node scripts/archive-resumed.mjs
```
