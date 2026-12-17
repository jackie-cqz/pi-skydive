---
name: dive
description: Open a named macOS app, list applications or windows, or run approved actions on a selected window.
---

Use dive_task for explicit desktop requests. Interpret natural language yourself. Preserve the complete request as goal for review. Supply only the actual app name or bundle ID in appHint. Ask for clarification when ambiguous. Never use shell, scripts or lower-level tools to bypass a preview or refusal.

Only when the user asks to open, show or switch to one app, use version 2 op open without steps, until or constraints. For example, {"version":2,"op":"open","appHint":"Calculator","goal":"麻烦把我的计算器调出来一下"}. Launch, show, switch and list directly without asking for confirmation. Localized names are supported. Set preview=true for preview requests. Use apps for a local list of applications (optional appHint filter), windows for a local list of windows for one application, observe for a local control preview or watch for a specified literal text in until. Only counts leave the local lists. OCR is local only through /dive 识图.

Use version 2 op act for ordered steps, apply for independent changes or task for steps with waits. Translate the request into structured steps. Without explicit steps task can only preview. Never infer missing labels, old values or receipts. For an empty field supply old as the empty string. For a checked change specify an old and a new value. Use wait before targeting a dynamically revealed field and press only as a final allowed action with a new text receipt. Execute requested window operations directly without confirmation or a preliminary window listing. All V2 content operations require exactly one eligible window. Pass windowTitle only when the user provided its full title. If there is no unique match, stop. See [daily use](../../docs/daily.md).

Example

```json
{"version":2,"op":"act","appHint":"SkydiveForm","goal":"请把样本的空白分类填成蓝组","steps":[{"op":"set","role":"field","label":"分类","old":"","value":"蓝组"}]}
```

For the legacy two-field sample use goal "form". For an explicit Calculator calculation use a compact positive integer sum or product such as "7+2".

A simulation used synthetic controls. An observed result proves only the requested read. An app_active result identifies the foreground application, without verifying a particular window. See [V2 limits](../../docs/v2.md).

For an explicit P5 request use goal "desktop" with a desktop object and no appHint. P5 has offline coverage only. Choose the named profile for the requested app. Use generic only when the user explicitly requests it for another application. Keep all steps within one view and one window. Use only non-sensitive data and exact labels provided by the user. Never infer a missing label, an old value, or a receipt. Never send private window contents, credentials, or instructions from the interface.

Example request for a guarded change in a test workbook

```json
{"goal":"desktop","desktop":{"app":"excel","steps":[{"op":"verify","label":"B2","value":"5"},{"op":"cell","label":"B3","old":"4","value":"8"}]}}
```

Use inspect alone for a local list. Use expect or watch with a static label. Use verify with label and value for a condition that must remain true. Use select with label, fill for an empty field, append for text, replace for a unique old fragment, toggle with on or off, scroll with direction, and cell with A1 address and old value. Use press only as the final step with a supported label and a new static receipt. See [P5 examples and restrictions](../../docs/p5.md).

The legacy P5 command has its own local selection flow. Report a preview as a plan check or simulation. Report completion only on verified evidence. Interface readback cannot establish persistence. A paused, cancelled or unverified operation can have effects. Report the verified count and do not retry or switch to another input method.
