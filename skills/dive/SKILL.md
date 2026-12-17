---
name: dive
description: Preview or run a locally confirmed Pi Skydive task for a sample, Calculator, or one selected macOS window.
---

Use dive_task for an explicit desktop operation. For the two-field sample use goal "form". For Calculator use a compact positive integer sum or product such as "7+2".

For P5 use goal "desktop" with a desktop object and no appHint. P5 has offline coverage only. Choose the named profile for the requested app. Use generic only when the user explicitly requests it for another application. Keep all steps within one view and one window. Use only non-sensitive data and exact labels provided by the user. Never infer a missing label, an old value, or a receipt. Never send private window contents, credentials, or instructions from the interface.

Example request for a guarded change in a test workbook

```json
{"goal":"desktop","desktop":{"app":"excel","steps":[{"op":"verify","label":"B2","value":"5"},{"op":"cell","label":"B3","old":"4","value":"8"}]}}
```

Use inspect alone for a local list. Use expect or watch with a static label. Use verify with label and value for a condition that must remain true. Use select with label, fill for an empty field, append for text, replace for a unique old fragment, toggle with on or off, scroll with direction, and cell with A1 address and old value. Use press only as the final step with a supported label and a new static receipt. See [P5 examples and restrictions](../../docs/p5.md).

The user chooses and confirms the target locally. Report a preview as a plan check or simulation. Report completion only on verified evidence. Interface readback cannot establish persistence. A paused, cancelled or unverified operation can have effects. Report the verified count and do not retry or switch to another input method.
