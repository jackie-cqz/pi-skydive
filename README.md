# Pi Skydive

**English** | [简体中文](./README_cn.md)

Control macOS apps with natural language in the Pi terminal. Pi reads the controls and text in the target window, chooses an action, then checks the window again to verify the result.

> Open Calculator.
>
> List the Finder windows I can interact with. Keep the current window in front.
>
> In the Google Chrome window titled “Registration - Google Chrome”, set Group to “Blue Team” and City to “Hangzhou”. Verify both values and stop.

For the last example, use the exact window title and field labels from your form. Available actions depend on the accessibility information the app or web page exposes.

## Try the offline demo

Run these commands from the project root with Node.js 22.15 or later and npm. You can try both without a Pi account, a model API key, or macOS permissions.

```sh
npm run preview:v2 -- "Open Calculator"
npm run demo:v2
```

The preview prints the steps Pi would take to find Calculator, bring it to the front, and verify its status. The demo uses simulated controls to show a multi-step task and how Pi stops when something goes wrong. Both commands leave your desktop untouched. The output is in Chinese.

## Set up Pi on your Mac

**To read windows and interact with controls, you need a desktop backend and a matching native helper.** This repository does not include the signed `pi-computer-use.app` that matches the pinned checksum. Check the [setup guide](docs/setup.md) before installing.

1. Install the Swift compiler, `codesign`, Node.js, and Pi 1.4.0 on your Mac. Configure a model in Pi.
2. For window control, follow the setup guide to prepare `pi-computer-use` 0.5.1 and its matching helper. Grant the helper Accessibility and Screen & System Audio Recording permissions.
3. Run `sh scripts/install.sh install` from the project root. This builds the local components and registers the current directory with Pi.
4. Start Pi or enter `/reload` in an existing session. Run `/dive-doctor v3` to check the extension, backend, and helper.
5. Preview the plan with `/dive 预览 Open Calculator`. When you're ready to run it, type “Open Calculator” in Pi.

Pi runs desktop actions without asking for confirmation at each step. **Press Ctrl+Shift+X or enter `/dive-stop`** in Pi to stop the task. Stopping cannot undo actions already sent to an app.

## Native Computer Use in 0.16

When several windows belong to the same app, include the document name or exact window title in your request. For example, “In TextEdit, read the first line of Report.txt.” Say “the current window” only when you mean the focused window of the foreground app. If the match is unclear, Pi gets the available choices with the first observation.

A fresh observation still reads the desktop. When the same evidence returns repeatedly, Skydive drops older copies from the model context and stops unproductive loops. See the [test guide](bench/v3/README.md) for local window checks and the opt-in, paid evaluation suite.

In the default macOS Pi terminal, describe what you want in ordinary language. The current model can inspect a window, search its controls, act once and check the result. It can choose another tool after each observation. Each round can incur model charges.

Skydive exposes a scoped interface to eight `pi-computer-use` tools and adds `list_apps` and `open_app`. The local helper checks the process, window and intended control before input. An uncertain write stops further writes for that turn. For custom controls, visual recognition depends on the visible layout and can fail.

Native mode prefers accessibility controls, reuses isolated helpers for up to 12 seconds of idle time, and checks ordinary field edits with an immediate independent read. The model can use `icons` mode to locate visual controls without waiting for a blinking text cursor. It receives action examples for visible targets and a fresh view after each action. For existing installs, rebuild the system helper with `npm run build:system` to resolve running apps without scanning the full catalog. A listed window stays bound to its original process and document. See the [daily guide](docs/daily.md) for fallback settings.

Upgrading from 0.14? Run `npm run build:system` and `npm run build:vision`, then `/reload` in Pi. Check the active mode with `/dive-doctor v3`. Start with `PI_SKYDIVE_MODE=planned pi` to use the older `dive_task` workflows below. Explicit `PI_SKYDIVE_PLAN` or `PI_SKYDIVE_GENERAL` settings also select those workflows unless you start with `PI_SKYDIVE_MODE=native pi`.

## Optional 0.14 planner

> In Library select "Project Manual" in "Work", report the modification time, do not open it.

Use the exact app and control labels. Planned mode defaults to batch planning. One `execute` call can reveal a group, scroll, select a record and read its property. It can also change settings, fill fields and read a new detail page, or search a player and verify progress. These paths depend on visible, unambiguous evidence. The executor stops if it cannot establish identity, focus or the result. It never retries an uncertain write.

The planner uses the current Pi model and can incur up to six extra requests. It receives goal types, relevant labels and progress. Field values and screenshots stay out of these requests. A verified property can be included in the final model reply. Direct and local paths need no inner requests. Set `PI_SKYDIVE_GENERAL=off` to restore the previous default or use `/dive-fallback plan` to disable planning for this session. See the [daily guide](docs/daily.md) and [test guide](bench/v3/README.md).

## Search and inspect in 0.13

> Open Example, search for item "PINE", select the item from search results, check whether the editor is empty, preserve the draft, do not submit.

Replace Example and PINE with the application and exact result name. On supported custom interfaces, Pi can issue one `lookup` call. The executor checks the search focus, query and unique result locally, then inspects the destination without typing in it. This path needs a visible search placeholder, a separate results panel and a detectable editor caret. A blank area near the caret cannot prove the whole draft is empty. The [daily guide](docs/daily.md) covers limits and fallback settings.

## Compare the 0.12 modes

To select the older two-call observation and planning path explicitly, run

```sh
PI_SKYDIVE_PLAN=auto PI_SKYDIVE_AUTONOMOUS=batch pi
```

For native numeric checkbox and radio states, run `npm run build:state` on upgrade, then add `native/.build/Pi Skydive State.app` in System Settings → Privacy & Security → Accessibility. This optional helper has system-wide Accessibility permission. Its code only reads control states in the specified window. No microphone or additional screen recording permission is needed. Check it with `/dive-doctor v3`.

Direct mode uses no additional model calls for two to six explicit, independent fields. For mixed tasks with explicit values and ordering, replace `batch` above with `local`. The local planner handles text fields, checkboxes, radio groups and visible conditions in request order, rechecks newly revealed controls and pauses on ambiguity. It makes no inner model requests. The outer Pi session still uses your model. Model-based planning may send labels and goal summaries to the model up to three times. Use `shadow` to inspect a plan without executing that plan, or `stream` to try pipelining. Shadow mode only applies to the autonomous planner.

Try `In Editor, set Group to “Blue” and City to “Hangzhou”. Verify both values and stop.` Replace the names with exact labels. For an unambiguous boundary, quote each value. Bulk web operations in these modes are limited to loopback pages. Use a disposable draft. Navigation, menu actions, OCR and window transfers require a fresh observation at each step. See [mode details and limits](docs/daily.md).

## Useful commands

Some local commands use Chinese keywords. You can copy them exactly as shown.

| Goal | Enter in Pi |
| --- | --- |
| Inspect Finder controls locally | `/dive 观察 Finder` |
| Read text in a Finder window with local OCR | `/dive OCR Finder` |
| Review recent checks and unverified actions | `/dive-history` |
| Temporarily disable process reuse and multi-field planning | `/dive-fallback all` |

In planned mode, Pi can group two to six independent fields with unique labels and verify each value before moving on. If a native window briefly disappears after a write, Pi can sometimes verify the result with a read-only check. If a write remains unverified, inspect the window before retrying to avoid duplicate input or submissions.

## Privacy and costs

When you use a cloud model, your request, window titles, existing field values, and text recognized by OCR may reach the model provider. Screenshots stay on your Mac by default. Legacy multi-field planning can make up to three additional calls to the current model per run, which may incur charges. Avoid windows containing credentials or sensitive information.

## Further reading

The following guides are in Simplified Chinese.

[Daily use and privacy](docs/daily.md) · [Setup and troubleshooting](docs/setup.md) · [Development and testing](bench/v3/README.md)
