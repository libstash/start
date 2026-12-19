#!/bin/bash
# Runs the reader calls of one /tune-context round: every <runs>/tmp/<id>.prompt, <count> times each, in
# parallel, against <runs>/runner-context/<NNN>/. Each output to <runs>/tmp/<NNN>-<id>-<run>.yaml (one JSON
# object), stderr to .err. A call without a JSON answer is run once more. Run from the repo root:
#   .claude/skills/tune-context/round.sh <runs> <NNN> <count> <timeout> [<first>]
# <first>: the first run number (default 1); a recheck passes <count> + 1, to add answers to the round.
# Prints one line per call (ok / FAIL); exits 1 if any call still failed.
set -u
runs=$1 nnn=$2 count=$3 timeout=$4 first=${5:-1}
last=$((first + count - 1))
skill=$(dirname "$0")
version=$PWD/$runs/runner-context/$nnn
[ -d "$version" ] || { echo "no version folder: $version" >&2; exit 2; }
ls "$runs"/tmp/*.prompt > /dev/null 2>&1 || { echo "no prompts in $runs/tmp/" >&2; exit 2; }

call() { # <id> <run>
  VERSION=$version PROMPT="$(cat "$runs/tmp/$1.prompt")" TIMEOUT=$timeout \
    docker compose -f "$skill/compose.yaml" --project-directory . run --rm -T reader \
    > "$runs/tmp/$nnn-$1-$2.yaml" 2> "$runs/tmp/$nnn-$1-$2.err"
}
ok() { # <file>: one JSON object with a non-empty answer
  python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); sys.exit(0 if d.get("answer") else 1)' "$1" 2> /dev/null
}

for prompt in "$runs"/tmp/*.prompt; do
  id=$(basename "$prompt" .prompt)
  for run in $(seq "$first" "$last"); do call "$id" "$run" & done
done
wait

failed=0
for prompt in "$runs"/tmp/*.prompt; do
  id=$(basename "$prompt" .prompt)
  for run in $(seq "$first" "$last"); do
    out=$runs/tmp/$nnn-$id-$run.yaml
    if ! ok "$out"; then call "$id" "$run"; fi
    if ok "$out"; then echo "ok   $out"; else echo "FAIL $out (see .err)"; failed=1; fi
  done
done
exit $failed
