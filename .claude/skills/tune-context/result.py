# The result file of one /tune-context round, from the reader outputs and the judge's scores. Standard library only.
#   python3 -I .claude/skills/tune-context/result.py totals <runs> <NNN>
#       checks <runs>/tmp/<NNN>-scores.json and prints passes, by_prompt, failing as JSON
#   python3 -I .claude/skills/tune-context/result.py write <runs> <NNN>
#       also reads <runs>/tmp/<NNN>-meta.json, writes <runs>/result-<NNN>.yaml, prints the round's line
# <NNN>-scores.json (written by the judge): {"<id>-<run>": {"<criterion>": "pass \"quote\"" | "fail \"why\""}}
# <NNN>-meta.json (written by the session): {"sha256", "judge", "change", "words", "kept", "why",
#   "changes": {"<selector>": "<new text>"}}; "change" null for round 0.
import glob, json, os, re, sys

FIELDS = ("seconds", "input_tokens", "output_tokens", "model")


def die(msg):
    print(msg, file=sys.stderr)
    sys.exit(1)


def load(runs, nnn):
    outputs = {}
    for f in sorted(glob.glob(os.path.join(runs, "tmp", f"{nnn}-*.yaml"))):
        key = os.path.basename(f)[len(nnn) + 1 : -len(".yaml")]
        try:
            outputs[key] = json.load(open(f))
        except ValueError:
            die(f"not one JSON object: {f}")
    if not outputs:
        die(f"no outputs in {runs}/tmp/ for {nnn}")
    try:
        scores = json.load(open(os.path.join(runs, "tmp", f"{nnn}-scores.json")))
    except (OSError, ValueError) as e:
        die(f"scores: {e}")
    if set(scores) != set(outputs):
        die(f"scores and outputs differ: missing {sorted(set(outputs) - set(scores))}, extra {sorted(set(scores) - set(outputs))}")
    criteria = None
    for key, score in scores.items():
        if criteria is None:
            criteria = list(score)
        if set(score) != set(criteria):
            die(f"{key}: not the same criteria as the others")
        for c, v in score.items():
            if not re.match(r'^(pass|fail) ".+"$', v or "", re.S):
                die(f'{key} {c}: not pass "quote" or fail "why": {v!r}')
    return outputs, scores, criteria


def totals(outputs, scores, criteria):
    order = []
    for key in outputs:
        pid = key.rsplit("-", 1)[0]
        if pid not in order:
            order.append(pid)
    passed = {k: sum(v.startswith("pass") for v in s.values()) for k, s in scores.items()}
    by_prompt = {}
    for pid in order:
        keys = [k for k in scores if k.rsplit("-", 1)[0] == pid]
        by_prompt[pid] = f"{sum(passed[k] for k in keys)}/{len(keys) * len(criteria)}"
    failing = {}
    for c in criteria:
        n = sum(scores[k][c].startswith("fail") for k in scores)
        if n:
            failing[c] = n
    return {
        "passes": f"{sum(passed.values())}/{len(scores) * len(criteria)}",
        "by_prompt": by_prompt,
        "failing": dict(sorted(failing.items(), key=lambda kv: -kv[1])),
        "order": order,
    }


def scalar(v):
    return json.dumps(v, ensure_ascii=False)  # a JSON scalar is a valid YAML scalar


def quoted(v):
    """Single-quoted, for scores: pass "quote" stays readable."""
    return "'" + " ".join(v.split("\n")).replace("'", "''") + "'"


def text(v, indent):
    """A block scalar if the text allows it, else a quoted string."""
    lines = v.rstrip("\n").split("\n")
    if not v.strip() or lines[0][:1] in (" ", "\t") or any("\t" in l[: len(l) - len(l.lstrip())] for l in lines):
        return scalar(v)
    pad = " " * indent
    return "|-\n" + "\n".join(pad + l if l.strip() else "" for l in lines)


def write(runs, nnn, outputs, scores, criteria, t):
    try:
        meta = json.load(open(os.path.join(runs, "tmp", f"{nnn}-meta.json")))
    except (OSError, ValueError) as e:
        die(f"meta: {e}")
    for k in ("sha256", "judge", "change", "words", "kept", "why", "changes"):
        if k not in meta:
            die(f"meta: no {k}")
    out = [f'version: "{nnn}"', f"sha256: {meta['sha256']}", f"judge: {meta['judge']}"]
    if meta.get("judge_model"):
        out.append(f"judge_model: {scalar(meta['judge_model'])}")
    out += [f"change: {scalar(meta['change'])}", f"words: {meta['words']}", f"passes: {t['passes']}", "by_prompt:"]
    out += [f"  {k}: {v}" for k, v in t["by_prompt"].items()]
    out += ["failing:" + ("" if t["failing"] else " {}")] + [f"  {k}: {v}" for k, v in t["failing"].items()]
    out += [f"kept: {str(bool(meta['kept'])).lower()}", f"why: {scalar(meta['why'])}", ""]
    out.append("changes:" + ("" if meta["changes"] else " {}"))
    out += [f"  {scalar(sel)}: {text(v, 4)}" for sel, v in meta["changes"].items()]
    out += ["", "answers:"]
    keys = sorted(scores, key=lambda k: (t["order"].index(k.rsplit("-", 1)[0]), int(k.rsplit("-", 1)[1])))
    for key in keys:
        pid, run = key.rsplit("-", 1)
        d = outputs[key]
        out += [f"  - prompt: {pid}", f"    run: {run}"]
        out += [f"    {f}: {scalar(d[f])}" for f in FIELDS if d.get(f) is not None]
        out.append(f"    answer: {text(d.get('answer', ''), 6)}")
        out.append(f"    commands: {scalar(d.get('commands', []))}")
        out.append("    score:")
        out += [f"      {c}: {quoted(scores[key][c])}" for c in criteria]
    with open(os.path.join(runs, f"result-{nnn}.yaml"), "w") as f:
        f.write("\n".join(out) + "\n")
    fails = ", ".join(f"{c} {n}" for c, n in t["failing"].items()) or "none"
    print(f"v{nnn}: {t['passes']}, {meta['words']} words, {'kept' if meta['kept'] else 'dropped'}; failing: {fails}")


if len(sys.argv) != 4 or sys.argv[1] not in ("totals", "write"):
    die("usage: result.py totals|write <runs> <NNN>")
cmd, runs, nnn = sys.argv[1:]
outputs, scores, criteria = load(runs, nnn)
t = totals(outputs, scores, criteria)
if cmd == "totals":
    print(json.dumps({k: v for k, v in t.items() if k != "order"}, indent=1))
else:
    write(runs, nnn, outputs, scores, criteria, t)
