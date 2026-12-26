"""Read-only reporting for historical event bundles and resumable runs."""

from collections import Counter, defaultdict
from math import ceil
from statistics import median
import json


def load(directory):
    plan = json.loads((directory / "plan.json").read_text())
    expected = {
        f"{key}-{cycle}-{j}": (key, cycle, j, row["kind"])
        for key, app in plan["apps"].items()
        for cycle in range(1, plan["rounds"] + 1)
        for j, row in enumerate(app["rows"], 1)
    }
    bundle = directory / "events.json"
    trials = directory / "trials"
    data = (
        json.loads(bundle.read_text())
        if bundle.exists()
        else [json.loads(f.read_text()) for f in sorted(trials.glob("*.json"))]
    )
    rows = {}
    for r in data:
        k = r["id"]
        if k in rows or expected.get(k) != (r["app"], r["cycle"], r["task"], r["kind"]):
            raise ValueError(f"invalid or duplicate trial {k}")
        if type(r["ok"]) is not bool or type(r["ms"]) is not int or r["ms"] < 0:
            raise ValueError(f"invalid outcome {k}")
        if r["ok"] and (r.get("blocked") or r.get("ambiguous") or not r.get("reloaded")):
            raise ValueError(f"unverified success {k}")
        if r["ok"] and not any("result" in e for e in r["events"]):
            raise ValueError(f"missing tool evidence {k}")
        if any(e.get("build") != plan["build"][:12] for e in r["events"] if "result" in e):
            raise ValueError(f"build mismatch {k}")
        tokens = r["usage"]["totalTokens"]
        if (
            type(tokens) is not int
            or tokens < 0
            or tokens != sum(e.get("tokens") or 0 for e in r["events"])
        ):
            raise ValueError(f"token mismatch {k}")
        rows[k] = r
    return plan, rows, expected


def ambiguous(r):
    return any(e.get("reason") == "ambiguous_window" for e in r["events"])


def stats(rows):
    rows = list(rows)
    times = sorted(r["ms"] for r in rows)
    first = [r for r in rows if r["cycle"] == 1]
    events = [e for r in rows for e in r["events"]]
    return dict(
        n=len(rows),
        ok=sum(r["ok"] for r in rows),
        firstN=len(first),
        firstOK=sum(r["ok"] for r in first),
        p50Ms=median(times) if times else None,
        p95Ms=times[ceil(len(times) * 0.95) - 1] if times else None,
        tokens=sum(r["usage"]["totalTokens"] for r in rows),
        incompleteUsage=sum(bool(r.get("missing")) for r in rows),
        toolCalls=sum("call" in e for e in events),
        repeated=sum(r.get("repeated", 0) for r in rows),
        ambiguousWindows=sum(map(ambiguous, rows)),
        autoChoice=Counter(e["windowChoice"] for e in events if e.get("windowChoice")),
        blocked=sum(bool(r.get("blocked")) for r in rows),
        uncertain=sum(bool(r.get("ambiguous")) for r in rows),
        noWriteSuccess=sum(
            r["ok"]
            and not r.get("acted")
            and r["kind"] in ("checkbox", "select", "focus", "calendar", "replace", "edit", "button")
            for r in rows
        ),
        denied=Counter(r["denial"] for r in rows if r.get("denial")),
        extended=sum(any(e.get("routeExtra") for e in r["events"]) for r in rows),
        failures=Counter(r.get("reason") or "unknown" for r in rows if not r["ok"]),
    )


def comparable(plan):
    # Accept only the randomized document suffix as a source of variation.
    data = {k: plan[k] for k in ("apps", "provider", "seed", "rounds")}
    text = json.dumps(data, sort_keys=True)
    return text.replace("_" + plan["tag"], "_TAG") if plan.get("tag") else text


def report(directory, baseline=None):
    plan, rows, expected = load(directory)
    result = dict(
        build=plan["build"][:12],
        planned=len(expected),
        missing=sorted(expected.keys() - rows.keys()),
        pending=sorted(f.stem for f in (directory / "trials").glob("*.live")),
        all=stats(rows.values()),
        apps={},
        kinds={},
    )
    groups = defaultdict(list)
    for r in rows.values():
        groups[(r["app"], r["task"])].append(r)
    complete = [g for g in groups.values() if len(g) == plan["rounds"]]
    result["completeTasks"] = len(complete)
    result["allRoundsOK"] = sum(all(r["ok"] for r in g) for g in complete)
    for field in ("app", "kind"):
        for k in sorted({r[field] for r in rows.values()}):
            result[field + "s"][k] = stats(r for r in rows.values() if r[field] == k)
    if baseline:
        old, before, _ = load(baseline)
        if comparable(old) != comparable(plan):
            raise ValueError("different tasks, answers, seed, rounds or model")
        ids = rows.keys() & before.keys()
        clean = [i for i in ids if not ambiguous(rows[i]) and not ambiguous(before[i])]
        both = [i for i in ids if rows[i]["ok"] and before[i]["ok"]]

        def pair(keys):
            return dict(
                before=stats(before[i] for i in keys),
                after=stats(rows[i] for i in keys),
                gained=sum(not before[i]["ok"] and rows[i]["ok"] for i in keys),
                lost=sum(before[i]["ok"] and not rows[i]["ok"] for i in keys),
            )

        result["baseline"] = old["build"][:12]
        result["sameHarness"] = (
            old["harness"] == plan["harness"] if "harness" in old and "harness" in plan else None
        )
        result["paired"] = pair(ids)
        result["withoutAmbiguousWindows"] = pair(clean)
        result["bothSuccessful"] = pair(both)
    return result
