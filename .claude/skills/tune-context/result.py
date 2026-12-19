# The result file of one /tune-context round, from the reader outputs and the judge's scores. Standard library only.
#   python3 -I .claude/skills/tune-context/result.py totals <runs> <NNN>
#       checks <runs>/tmp/<NNN>-scores.json and prints passes, by_prompt, failing as JSON
#   python3 -I .claude/skills/tune-context/result.py write <runs> <NNN>
#       also reads <runs>/tmp/<NNN>-meta.json, writes <runs>/result-<NNN>.yaml, prints the round's line
# <NNN>-scores.json (written by the judge): {"<id>-<run>": {"<criterion>": "pass \"quote\"" | "fail \"why\""}}
# <NNN>-meta.json (written by the session): {"sha256", "judge", "change", "kept", "why"}; "change" null for
#   round 0. "words" and "changes" come from <NNN>-parts.json, else from meta.
#   python3 -I .claude/skills/tune-context/result.py parts <runs> <NNN> <start> <best> <selector>... [--locked <selector>...]
#       the mutable parts of version <NNN> (runner-context/<NNN>/), by the case's `variables` (`all`, or selectors);
#       resolved on version <start> (round 0 of this hash). Checks that everything else is byte-identical to
#       version <best>; writes <runs>/tmp/<NNN>-parts.json: {"words", "changes"} (changes against <start>).
#       Selectors: <file>, <file>#<heading>[/<child>...] (the heading line stays locked), <file>:<a>-<b>,
#       <file>:<n> (lines of <start>), <file>#/<json/pointer> (JSON files only).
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
    try:
        meta.update(json.load(open(os.path.join(runs, "tmp", f"{nnn}-parts.json"))))
    except OSError:
        pass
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



# --- parts: the mutable parts of a version -------------------------------------------------------------------

HEADING = re.compile(r"^(#{1,6})[ \t]+(.+?)[ \t#]*$")
FENCE = re.compile(r"^(```|~~~)")


def headings(text):
    """(start offset of the line, end offset of the line, level, title) of each markdown heading, outside fences."""
    out, pos, fenced = [], 0, False
    for line in text.splitlines(keepends=True):
        bare = line.rstrip("\n")
        if FENCE.match(bare):
            fenced = not fenced
        elif not fenced:
            m = HEADING.match(bare)
            if m:
                out.append((pos, pos + len(line), len(m.group(1)), m.group(2)))
        pos += len(line)
    return out


def section_span(text, path, sel, with_heading=False):
    """The body of a section (after its heading line, up to the next heading of the same or a higher level);
    with_heading: from the heading line on (for a locked section)."""
    lo, hi, level, head = 0, len(text), 0, 0
    for title in path.split("/"):
        hs = [h for h in headings(text) if lo <= h[0] < hi and h[2] > level]
        found = [h for h in hs if h[3] == title]
        if len(found) != 1:
            die(f"{sel}: heading {title!r} found {len(found)} times")
        start, body, lvl, _ = found[0]
        end = next((h[0] for h in headings(text) if h[0] > start and h[2] <= lvl), len(text))
        lo, hi, level, head = body, min(end, hi), lvl, start
    return (head if with_heading else lo), hi


def line_span(text, a, b, sel):
    lines = text.splitlines(keepends=True)
    if not 1 <= a <= b <= len(lines):
        die(f"{sel}: lines {a}-{b} outside the file ({len(lines)} lines)")
    return sum(map(len, lines[: a - 1])), sum(map(len, lines[:b]))


def parse_selector(sel):
    """(file, kind, arg): kind is all, file, heading, lines or pointer."""
    if sel == "all":
        return None, "all", None
    if "#/" in sel:
        f, ptr = sel.split("#/", 1)
        return f, "pointer", "/" + ptr
    if "#" in sel:
        f, h = sel.split("#", 1)
        return f, "heading", h
    m = re.match(r"^(.+):(\d+)(?:-(\d+))?$", sel)
    if m:
        return m.group(1), "lines", (int(m.group(2)), int(m.group(3) or m.group(2)))
    return sel, "file", None


def pointer_get(doc, ptr, sel):
    for part in ptr.split("/")[1:]:
        part = part.replace("~1", "/").replace("~0", "~")
        try:
            doc = doc[int(part)] if isinstance(doc, list) else doc[part]
        except (KeyError, IndexError, ValueError, TypeError):
            die(f"{sel}: pointer does not resolve")
    return doc


def pointer_blank(doc, ptr):
    """A copy of doc with the value at ptr replaced by None, for comparing the rest."""
    doc = json.loads(json.dumps(doc))
    *path, last = [p.replace("~1", "/").replace("~0", "~") for p in ptr.split("/")[1:]]
    cur = doc
    for p in path:
        cur = cur[int(p)] if isinstance(cur, list) else cur[p]
    if isinstance(cur, list):
        cur[int(last)] = None
    else:
        cur[last] = None
    return doc


def files_of(folder):
    out = {}
    for root, _, names in os.walk(folder):
        for n in names:
            full = os.path.join(root, n)
            out[os.path.relpath(full, folder)] = open(full, encoding="utf-8").read()
    return out


def merge(spans):
    spans = sorted(spans)
    out = []
    for a, b in spans:
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], b), out[-1][2] + 1)
        else:
            out.append((a, b, 1))
    return [(a, b) for a, b, _ in out]


def subtract(spans, holes):
    out = []
    for a, b in spans:
        cuts = [(max(a, x), min(b, y)) for x, y in holes if x < b and y > a]
        pos = a
        for x, y in sorted(cuts):
            if x > pos:
                out.append((pos, x))
            pos = max(pos, y)
        if pos < b:
            out.append((pos, b))
    return out


def regions(start, best, version, mutable, locked):
    """{label: (start text, version text)} of each mutable region; dies if anything else differs from best."""
    files = sorted(set(start) | set(best) | set(version))
    for f in files:
        if f not in start or f not in version or f not in best:
            die(f"{f}: missing from a version (start, best or {f!r} added or removed)")
    by_file = {}
    for sel in mutable:
        f, kind, arg = parse_selector(sel)
        if kind == "all":
            for g in files:
                by_file.setdefault(g, []).append((g, "file", None, g))
        else:
            if f not in start:
                die(f"{sel}: no file {f}")
            by_file.setdefault(f, []).append((f, kind, arg, sel))
    holes = {}
    for sel in locked:
        f, kind, arg = parse_selector(sel)
        if kind in ("all", "file"):
            die(f"--locked {sel}: give a section, lines or a pointer")
        holes.setdefault(f, []).append((kind, arg, sel))
    out = {}
    for f in files:
        sels = by_file.get(f, [])
        if not sels:
            if version[f] != best[f]:
                die(f"{f}: changed, but nothing in it is mutable")
            continue
        if any(k == "pointer" for _, k, _, _ in sels) or any(k == "pointer" for k, _, _ in holes.get(f, [])):
            try:
                docs = [json.loads(x[f]) for x in (start, best, version)]
            except ValueError:
                die(f"{f}: a pointer selector needs a JSON file")
            ptrs = [arg for _, k, arg, _ in sels if k == "pointer"]
            if len(ptrs) != len(sels):
                die(f"{f}: mix of pointer and other selectors")
            def blank(d):
                for ptr in ptrs:
                    d = pointer_blank(d, ptr)
                return json.dumps(d, sort_keys=True)

            if blank(docs[2]) != blank(docs[1]):
                die(f"{f}: changed outside {', '.join(ptrs)}")
            for _, _, ptr, sel in sels:
                a, b = (pointer_get(docs[0], ptr, sel), pointer_get(docs[2], ptr, sel))
                show = lambda v: v if isinstance(v, str) else json.dumps(v, indent=2, ensure_ascii=False)
                out[sel] = (show(a), show(b))
            continue
        text = start[f]
        spans, labels = [], {}
        for _, kind, arg, sel in sels:
            span = (0, len(text)) if kind == "file" else section_span(text, arg, sel) if kind == "heading" else line_span(text, *arg, sel)
            spans.append(span)
            labels[span] = sel
        hole_spans = [
            section_span(text, arg, sel, with_heading=True) if kind == "heading" else line_span(text, *arg, sel)
            for kind, arg, sel in holes.get(f, [])
        ]
        muts = subtract(merge(spans), hole_spans)
        # alternate locked and mutable segments of the start version
        segs, pos = [], 0
        for a, b in muts:
            segs.append(("locked", text[pos:a]))
            segs.append(("mutable", (a, b)))
            pos = b
        segs.append(("locked", text[pos:]))
        for name, other in (("best", best[f]), ("this version", version[f])):
            cur, found = 0, []
            for i, (kind, val) in enumerate(segs):
                if kind == "mutable":
                    continue
                if i == 0:
                    ok = other.startswith(val)
                    at = 0
                elif i == len(segs) - 1:
                    ok = other.endswith(val) and len(other) - len(val) >= cur
                    at = len(other) - len(val)
                else:
                    at = other.find(val, cur) if val else cur
                    ok = at >= 0
                if not ok:
                    die(f"{f}: {name} changed outside the mutable parts (near {val[:60]!r})")
                found.append((at, at + len(val)))
                cur = at + len(val)
            if name == "this version":
                for j, (a, b) in enumerate(muts):
                    label = next((labels[s] for s in labels if s[0] <= a < s[1]), f)
                    if label in out:
                        label = f"{label} ({j + 1})"
                    out[label] = (text[a:b], other[found[j][1] : found[j + 1][0]])
    return out


def parts(runs, nnn, start_nnn, best_nnn, args):
    if "--locked" in args:
        i = args.index("--locked")
        mutable, locked = args[:i], args[i + 1 :]
    else:
        mutable, locked = args, []
    if not mutable:
        die("parts: give the mutable selectors, or all")
    base = os.path.join(runs, "runner-context")
    start, best, version = (files_of(os.path.join(base, n)) for n in (start_nnn, best_nnn, nnn))
    rs = regions(start, best, version, mutable, locked)
    words = sum(len(new.split()) for _, new in rs.values())
    changes = {label: new.strip("\n") + "\n" for label, (old, new) in rs.items() if old != new}
    os.makedirs(os.path.join(runs, "tmp"), exist_ok=True)
    with open(os.path.join(runs, "tmp", f"{nnn}-parts.json"), "w") as f:
        json.dump({"words": words, "changes": changes}, f, ensure_ascii=False, indent=1)
    print(json.dumps({"words": words, "changed": list(changes)}))

if len(sys.argv) >= 6 and sys.argv[1] == "parts":
    parts(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6:])
    sys.exit(0)
if len(sys.argv) != 4 or sys.argv[1] not in ("totals", "write"):
    die("usage: result.py totals|write <runs> <NNN>, or parts <runs> <NNN> <start> <best> <selector>... [--locked ...]")
cmd, runs, nnn = sys.argv[1:]
outputs, scores, criteria = load(runs, nnn)
t = totals(outputs, scores, criteria)
if cmd == "totals":
    print(json.dumps({k: v for k, v in t.items() if k != "order"}, indent=1))
else:
    write(runs, nnn, outputs, scores, criteria, t)
