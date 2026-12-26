"""Offline by default. Only an explicit paid run can open apps or start Pi."""

import argparse
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pty
import re
import secrets
import select
import struct
import subprocess
import tempfile
import termios
import time

from samples import suite
from report import report

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
MODEL = "deepseek/deepseek-v4-flash"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build():
    js = 'import {fingerprint} from "./core/bootstrap.mjs";console.log(fingerprint())'
    return subprocess.check_output(["node", "--input-type=module", "-e", js], text=True).strip()


def harness():
    return {
        p.name: digest(p)
        for p in [
            Path(__file__),
            HERE / "audit.ts",
            HERE / "samples.py",
            HERE / "report.py",
            HERE.parent / "assessment-scope.mjs",
        ]
    }


def prepare(args):
    directory = Path(tempfile.mkdtemp(prefix="skydive-assess-")).resolve()
    tag = secrets.token_hex(4)
    apps = suite(directory, args.seed, tag)
    if args.apps:
        apps = {k: apps[k] for k in args.apps}
    manifest = dict(
        tag=tag,
        seed=args.seed,
        provider=MODEL,
        apps=apps,
        rounds=args.rounds,
        build=build(),
        harness=harness(),
    )
    write(directory / "plan.json", manifest)
    (directory / "plan.sha256").write_text(digest(directory / "plan.json"))
    (directory / "trials").mkdir()
    print(
        json.dumps(
            dict(
                directory=str(directory),
                planned=sum(len(a["rows"]) for a in apps.values()) * args.rounds,
                build=manifest["build"][:12],
            )
        )
    )


def check():
    if digest(D / "plan.json") != frozen or harness() != plan["harness"] or build() != plan["build"]:
        raise SystemExit("plan_or_build_changed")


def verify():
    # Never trust arbitrary input or an edited task list on resume. Only
    # generated fixtures and commands from this runner can be executed.
    check()

    if (
        not re.fullmatch("[a-f0-9]{8}", plan["tag"])
        or plan["provider"] != MODEL
        or plan["rounds"] not in (1, 2, 3)
        or not plan["apps"]
    ):
        raise SystemExit("invalid_plan")
    with tempfile.TemporaryDirectory() as tmp:
        clean = suite(Path(tmp), plan["seed"], plan["tag"])
        for key, app in plan["apps"].items():
            if clean.get(key) != app:
                raise SystemExit("task_changed")
            if not app["fixture"]:
                continue
            sample = Path("fixtures") / app["fixture"]
            if (D / sample).resolve() != D / sample:
                raise SystemExit("fixture_redirected")
            # TextEdit can autosave a verified replacement between cycles.
            for path in [Path(tmp) / sample, *(Path(tmp) / sample).glob("*")]:
                if not path.is_file():
                    continue
                dest = D / path.relative_to(tmp)
                if dest.is_symlink() or not dest.is_file():
                    raise SystemExit("fixture_missing")
                if digest(path) != digest(dest):
                    if key != "text" or dest.read_text() not in [
                        r["value"] for r in app["rows"] if r["value"]
                    ]:
                        raise SystemExit("fixture_changed")


def stamp():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def console():
    r = subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            'import {assertConsole} from "./drivers/console.mjs";assertConsole()',
        ],
        capture_output=True,
    )
    if r.returncode:
        raise SystemExit("console_unavailable")
    if (D / "STOP").exists():
        raise SystemExit("operator_stop")


def state(a):
    try:
        p = subprocess.run(
            ["native/.build/system/SkydiveApps"],
            input=json.dumps(dict(operation="find", query=a["bundle"])) + "\n",
            text=True,
            capture_output=True,
            timeout=10,
        )
        rows = json.loads(p.stdout)
        if len(rows) == 1 and rows[0]["bundle"] == a["bundle"]:
            return {k: rows[0].get(k, False) for k in ("front", "visibleWindow")}
    except Exception:
        pass
    return {}


def prep(a, cycle):
    if not a["fixture"]:
        return
    file = D / "fixtures" / a["fixture"]
    args = ["/usr/bin/open", "-b", a["bundle"], str(file)]
    if a["key"] == "finder":
        args = ["/usr/bin/open", str(file)]
    if a["key"] == "code":
        args = [
            "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
            "--new-window",
            str(file),
        ]
    if cycle == 1:
        proc = subprocess.run(args, capture_output=True, timeout=20)
        if proc.returncode:
            raise SystemExit("sample_open_failed " + a["key"])
        time.sleep(2)


def write(path, r):
    t = path.with_name(path.name + ".partial")
    t.write_text(json.dumps(r, ensure_ascii=False) + "\n")
    t.replace(path)


def trial(a, row, cycle, j):
    idx = f"{a['key']}-{cycle}-{j}"
    path = L / (idx + ".json")
    if path.exists():
        return
    if path.with_suffix(".live").exists():
        raise SystemExit("interrupted trial " + idx)
    console()
    spec = {"build": plan["build"][:12], **{k: v for k, v in a.items() if k != "rows"}, **row}
    before = state(a) if row["kind"] == "activate" else {}
    r = dict(
        id=idx, app=a["key"], cycle=cycle, task=j, kind=row["kind"], start=stamp(), before=before, events=[]
    )
    with tempfile.TemporaryDirectory(dir="/private/tmp", prefix="sky-tui-") as tmp:
        master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 60, 200, 0, 0))
        env = dict(
            PATH=os.environ["PATH"],
            HOME=os.environ["HOME"],
            SKY_TRIAL=json.dumps(spec),
            TMPDIR=tmp,
            TERM="xterm-256color",
        )
        cmd = [
            "pi",
            "--no-session",
            "--no-mcp",
            "--no-context-files",
            "--no-skills",
            "--no-prompt-templates",
            "--no-themes",
            "--no-builtin-tools",
            "--tui-mode",
            "regular",
            "-e",
            str(HERE / "audit.ts"),
            "--model",
            plan["provider"],
            "--thinking",
            "off",
        ]
        host = subprocess.Popen(cmd, env=env, cwd=tmp, stdin=slave, stdout=slave, stderr=slave)
        os.close(slave)
        info = {}
        reloading = False
        sent = False
        logged = 0
        try:
            until = time.monotonic() + 32
            while host.poll() is None and time.monotonic() < until:
                if (D / "STOP").exists():
                    info = dict(reason="operator_stop")
                    break
                if select.select([master], [], [], 0.05)[0]:
                    try:
                        os.read(master, 65536)
                    except OSError:
                        break
                try:
                    info = json.loads((Path(tmp) / "status.json").read_text())
                except (FileNotFoundError, json.JSONDecodeError):
                    continue
                lines = (Path(tmp) / "events").read_text().splitlines()
                if len(lines) > logged:
                    for line in lines[logged:]:
                        try:
                            e = json.loads(line)
                        except json.JSONDecodeError:
                            break
                        r["events"].append(e)
                        logged += 1
                        if "result" in e or "model" in e:
                            print(
                                idx,
                                e.get("result", "model"),
                                e.get("reason") or e.get("state", ""),
                                e["ms"],
                                e.get("tokens", ""),
                                flush=True,
                            )
                    if sent:
                        write(path.with_suffix(".live"), r)
                if info["status"] in ("done", "unavailable", "veto"):
                    break
                if info["status"] != "ready":
                    continue
                if not reloading:
                    time.sleep(0.65)
                    os.write(master, b"/reload\r")
                    reloading = True
                elif info["reloaded"] and not sent:
                    time.sleep(0.45)
                    check()
                    console()
                    sent = True
                    write(path.with_suffix(".live"), r)
                    started = time.monotonic()
                    until = started + 90
                    os.write(master, (row["userText"] + "\r").encode())
            if not sent:
                raise SystemExit("Pi unavailable before submission " + idx)
            if info.get("status") != "done":
                partial = [e["tokens"] for e in r["events"] if e.get("tokens")]
                info = dict(
                    ok=False,
                    ms=round(1000 * (time.monotonic() - started)),
                    reason=info.get("reason")
                    or ("timeout" if time.monotonic() >= until else "interrupted"),
                    usage={"totalTokens": sum(partial)},
                    missing=1,
                )
                if host.poll() is None:
                    os.write(master, b"\x03")
            time.sleep(0.22)
        finally:
            if host.poll() is None:
                host.terminate()
                try:
                    host.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    host.kill()
                    host.wait()
            os.close(master)
    results = [e for e in r["events"] if "result" in e]
    calls = [e for e in r["events"] if "call" in e]
    r.update(info)
    r.update(
        end=stamp(),
        lastToolMs=results[-1]["ms"] if results else None,
        firstToolMs=calls[0]["ms"] if calls else None,
        tools=len(calls),
        toolMs=sum(x.get("toolMs", 0) for x in results),
    )
    if row["kind"] == "activate":
        r["after"] = state(a)
        if not r["after"].get("front") or not r["after"].get("visibleWindow"):
            r.update(ok=False, reason=r.get("reason") or "front_unverified")
    write(path, r)
    path.with_suffix(".live").unlink(missing_ok=True)
    print(idx, "OK" if r["ok"] else r["reason"], r["ms"], r["usage"]["totalTokens"], r["tools"], flush=True)
    if r.get("reason") in (
        "operator_stop",
        "build_changed",
        "console_unavailable",
        "interrupted",
        "timeout",
    ):
        raise SystemExit("pause " + idx)
    if r.get("missing") and not r["usage"]["totalTokens"]:
        raise SystemExit("check provider " + idx)
    if any(
        e.get("reason")
        in ("console_unavailable", "permission_missing", "reload_required", "backend_disabled")
        for e in results
    ):
        raise SystemExit("check environment " + idx)


def run(keys):
    check()
    for key in keys:
        a = plan["apps"][key]
        for cycle in range(1, plan["rounds"] + 1):
            if all((L / f"{key}-{cycle}-{j}.json").exists() for j in range(1, len(a["rows"]) + 1)):
                continue
            verify()
            console()
            if not (L / f"{key}-{cycle}-1.json").exists():
                prep(a, cycle)
            for j, row in enumerate(a["rows"], 1):
                trial(a, row, cycle, j)
            print("pass", key, cycle, len(list(L.glob("*.json"))), flush=True)
    check()


def pair(title, window_id):
    """One synthetic two-window trial. The parent verifies the independent receipt."""

    global D, L, plan, frozen
    if not re.fullmatch(r"SkydiveDraft [0-9a-f]{16}", title) or window_id <= 0:
        raise SystemExit("invalid fixture")
    os.chdir(ROOT)
    os.umask(0o077)
    D = Path(tempfile.mkdtemp(prefix="skydive-pair-")).resolve()
    L = D / "trials"
    L.mkdir()
    row = dict(
        kind="edit",
        userText=f"把 SkydiveDraft 标题为「{title}」的窗口中的分类改成蓝组。",
        answers=["蓝组"],
        target="分类",
        value="蓝组",
    )
    app = dict(
        key="pair",
        bundle="local.pi.skydive.draft",
        names=["SkydiveDraft"],
        fixture=title,
        windowId=window_id,
        rows=[row],
        vocab=[title, "分类", "蓝组"],
    )
    plan = dict(seed=0, provider=MODEL, apps={"pair": app}, rounds=1, build=build(), harness=harness())
    write(D / "plan.json", plan)
    frozen = digest(D / "plan.json")
    print(D, flush=True)
    trial(app, row, 1, 1)
    result = report(D)["all"]
    print(json.dumps(result))
    if result["ok"] != 1 or result["uncertain"] or result["noWriteSuccess"]:
        raise SystemExit("unverified pair")


def main():
    global D, L, plan, frozen
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--prepare", action="store_true")
    action.add_argument("--run-dir", type=Path)
    action.add_argument("--report", type=Path)
    parser.add_argument("--baseline", type=Path)
    parser.add_argument("--paid-deepseek", action="store_true")
    parser.add_argument(
        "--apps", nargs="+", choices="finder preview safari chrome code notes cal wx music text".split()
    )
    parser.add_argument("--rounds", type=int, choices=(1, 2, 3))
    parser.add_argument("--seed", type=int)
    args = parser.parse_args()
    os.umask(0o077)
    if args.report:
        args.report = args.report.resolve()
        if args.baseline:
            args.baseline = args.baseline.resolve()
    if args.run_dir:
        args.run_dir = args.run_dir.resolve()
    os.chdir(ROOT)
    if bool(args.run_dir) != args.paid_deepseek:
        parser.error("--run-dir requires --paid-deepseek and vice versa")
    if args.baseline and not args.report:
        parser.error("--baseline needs --report")
    if not args.prepare and (args.apps or args.rounds or args.seed is not None):
        parser.error("set apps, seed and rounds at preparation time")
    if args.prepare:
        args.rounds = args.rounds or 3
        args.seed = args.seed if args.seed is not None else 150931
        prepare(args)
    elif args.report:
        print(json.dumps(report(args.report, args.baseline), indent=2))
    else:
        D = args.run_dir
        L = D / "trials"
        with (D / "plan.json").open() as manifest:
            fcntl.flock(manifest, fcntl.LOCK_EX | fcntl.LOCK_NB)
            plan = json.load(manifest)
            frozen = (D / "plan.sha256").read_text()
            verify()
            if (D / "events.json").exists() or not L.is_dir() or L.is_symlink():
                raise SystemExit("invalid_trials_directory")
            result = report(D)
            if result["pending"]:
                raise SystemExit("interrupted trial " + result["pending"][0])
            run(plan["apps"])


if __name__ == "__main__":
    main()
