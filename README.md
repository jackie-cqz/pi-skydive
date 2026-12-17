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

## Useful commands

Some local commands use Chinese keywords. You can copy them exactly as shown.

| Goal | Enter in Pi |
| --- | --- |
| Inspect Finder controls locally | `/dive 观察 Finder` |
| Read text in a Finder window with local OCR | `/dive OCR Finder` |
| Review recent checks and unverified actions | `/dive-history` |
| Temporarily disable process reuse and multi-field planning | `/dive-fallback all` |

When you specify two to six independent text fields with unique labels, Pi can plan them together and verify each value before moving on. If a native window briefly disappears after a write, Pi can sometimes verify the result with a read-only check. If a write remains unverified, inspect the window before retrying to avoid duplicate input or submissions.

## Privacy and costs

When you use a cloud model, your request, window titles, existing field values, and text recognized by OCR may reach the model provider. Screenshots stay on your Mac by default. Multi-field planning can make up to three additional calls to the current model per run, which may incur charges. Avoid windows containing credentials or sensitive information.

## Further reading

The following guides are in Simplified Chinese.

[Daily use and privacy](docs/daily.md) · [Setup and troubleshooting](docs/setup.md) · [Development and testing](bench/v3/README.md)
