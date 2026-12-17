---
name: dive
description: Preview or run a locally confirmed Pi Skydive task for a sample, Calculator, or one selected macOS window.
---

Use dive_task for an explicit desktop operation. For an application launch such as 打开微信, use {"version":2,"op":"task","appHint":"微信","goal":"打开微信"}. For window edits use exact user-supplied conditions and labels. Use set on field, search or document with explicit old and value, toggle on check, or press on an allowed button with a new receipt. Do not use shell commands, scripts, or low-level tools to bypass a preview, rejection, missing target or unsupported action. OCR is local only through the user's /dive 识图 command. See [daily use](../../docs/daily.md). For the two-field sample use goal "form". For Calculator use a compact positive integer sum or product such as "7+2".

For a natural-language desktop request, prefer one dive_task call with version 2, op task, appHint, the original goal, and any explicit constraints or until condition. Only supply steps when the user gave exact labels and conditions. Use observe for a requested read-only view, watch for a specified static text, act for an ordered plan, or apply for confirmed independent fields. The user selects the window and approves the mode locally. Never call lower-level desktop tools to bypass a refusal. If the target or evidence is unclear, report the limitation. P5 and V2 preview results do not establish live application support.

Example

```json
{"version":2,"op":"task","appHint":"Chrome","goal":"把学习资料中的项目草稿改成项目文档","constraints":["网址不变","重名停止","只保存一次"],"until":"重新打开后名称正确，原网址和分组未变"}
```

A simulation used synthetic controls. An observed result proves only the requested read. An app_active result identifies the foreground application, without verifying a particular window. See [V2 limits](../../docs/v2.md).

For an explicit P5 request use goal "desktop" with a desktop object and no appHint. P5 has offline coverage only. Choose the named profile for the requested app. Use generic only when the user explicitly requests it for another application. Keep all steps within one view and one window. Use only non-sensitive data and exact labels provided by the user. Never infer a missing label, an old value, or a receipt. Never send private window contents, credentials, or instructions from the interface.

Example request for a guarded change in a test workbook

```json
{"goal":"desktop","desktop":{"app":"excel","steps":[{"op":"verify","label":"B2","value":"5"},{"op":"cell","label":"B3","old":"4","value":"8"}]}}
```

Use inspect alone for a local list. Use expect or watch with a static label. Use verify with label and value for a condition that must remain true. Use select with label, fill for an empty field, append for text, replace for a unique old fragment, toggle with on or off, scroll with direction, and cell with A1 address and old value. Use press only as the final step with a supported label and a new static receipt. See [P5 examples and restrictions](../../docs/p5.md).

The user chooses and confirms the target locally. Report a preview as a plan check or simulation. Report completion only on verified evidence. Interface readback cannot establish persistence. A paused, cancelled or unverified operation can have effects. Report the verified count and do not retry or switch to another input method.
