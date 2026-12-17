# V2 交付清单 · 2026-12-17

日常可用范围见[正式入口说明](../daily.md)和[独立回归](daily.json)。下表保留专项验收的能力边界。

对应[方案第 11 节](../../Pi-Skydive-v2.html)的 12 项验收。第 01、02、04、05、06、07、08、09 项已有对应的限定范围证据。03、10、12 部分覆盖，11 按用户决定暂缓。见[早期实机验证](acceptance-live.md)和[Pi 侧补测](acceptance-resumed.md)。HTML 手工勾选进度保持原样。

| 验收项 | 已有证据 | 实测结论和剩余范围 |
| --- | --- | --- |
| 01 后端可用 | [扩展打包、干净安装、移除与切回旧版](../../scripts/check-package.sh)，[5 份源码及 8 个参数定义](../../scripts/audit-v2.mjs) | [固定 npm 版和原生助手已安装](p6-live.json)，[第三方包与源码助手的隔离升级回退已通过](backend-lifecycle.json)，未迁移 TCC 授权 |
| 02 Pi 真实嵌套调用 | [Pi 交互终端](../../scripts/check-v2.py)调用内存工具，单次任务刷新两轮，拦截直接底层调用 | [通过同一入口读取真实选定窗口](p6-live.json)，验证范围限自建样本 |
| 03 授权与留存 | [单次许可及参数约束](../../drivers/pi-computer-use.mjs)，[拒绝和过期测试](../../tests/v2.test.mjs) | [权限归属已确认](p6-live.json)，[Pi 留存及调用白名单对照已完成](pi-retention.md)，[实窗标记补测通过](acceptance-resumed.md)。原始 JSON 事件仍可见参数与结果，未全面审计外发与系统缓存 |
| 04 新界面控件 | [异步表单、访达和同名停止](../../tests/v2-workflows.test.mjs)，[网页测试资料](../../fixtures/v2/index.html) | [Chrome 动态控件通过](acceptance-live.md)，[访达同名停止、唯一选择及路径大小核验通过](acceptance-resumed.md) |
| 05 真实模型流 | [DeepSeek 与原生表单](p7-live.json)两轮首个动作均早于流结束进入适配器，刷新后无旧代次写入 | 已在限定样本通过。更大样本的性能对照和其他应用待测 |
| 06 持久化与去重 | [书签重开、单次保存、回执丢失](../../tests/v2-workflows.test.mjs)，[文件核对](../../tests/v2-assets.test.mjs) | [隔离 Chrome 改名、冷重开、整树对比及回执丢失均通过](acceptance-live.md) |
| 07 多窗口与办公 | [来源与目标分离](../../tests/v2-windows.test.mjs)，[数据裁判](../../bench/v2/judges.mjs)，[文件旁侧变化](../../bench/v2/assets.mjs) | [文本编辑、Excel、Chrome 与三窗口对账共五组通过](acceptance-live.md)，仅限临时样本 |
| 08 停止、取消与恢复 | [100 次停止、80 次故障注入、七类任务](v2-offline.json)，内存停止后新增派发为零 | [Pi 宿主分阶段 100 次停止、80 次响应注入通过](acceptance-live.md)，[停止面板按钮和管道断开已测](acceptance-resumed.md)，在途结果单列，后端撤权时延未知 |
| 09 后台和前台 | [干扰检查和输入参数](../../tests/v2-experience.test.mjs) | [后台三次 AX 写入、205 次干扰采样，前台点击、原生拖拽和滚动通过](acceptance-resumed.md)。多行设值及选区通过，混合文本逐键输入存在偏差 |
| 10 视觉与定位 | [图像策略与坐标测试](../../core/experience.mjs)，[原生单窗诊断源码](../../native/Vision/WindowVision.swift)已编译 | [本机纯图、OCR、两种尺寸、遮挡、移动和引导生成通过](acceptance-resumed.md)。单屏 2×，外部视觉模型和跨屏未测 |
| 11 同题对照 | [配对计划与评分](../../bench/v2/protocol.mjs)，[试验控制与中断](../../bench/v2/trials.mjs) | 按用户决定保留 DSH 对照，四组正式运行 0/280，不作速度或优劣结论 |
| 12 完整功能对齐 | [实机按名称发现与取消](app-discovery.json)、[模拟同名与身份变化](../../tests/v2-apps.test.mjs)，[停止](../../native/Control/main.swift)、[语音](../../native/Voice/main.swift)及[应用组件](../../native/System/main.swift)已编译 | [限定样本启动、显示、激活、指针、宿主停止及语音取消已测](acceptance-resumed.md)。未开启麦克风，未测转写、通用窗口恢复和长按 |

复现命令见 [V2 使用说明](../v2.md)。正式评测、跨应用写入和图像外发均未开启。真实接口若返回不同的身份字段、焦点信息或回执，仍需适配并补录脱敏样本。
