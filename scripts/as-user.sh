#!/usr/bin/env bash
# Runs a command as <uid>:<gid> in a container started as root:
#   entrypoint: [bash, <repo>/scripts/as-user.sh, "${DOCKER_USER}", <command>, <args>...]
# ssh stops for a user it cannot find in /etc/passwd, and only root can add one: so the container starts as root,
# this adds the user with $HOME as its home (where ~/.ssh is mounted), then runs the command as that user, so what it
# writes to the repo belongs to the host user. A uid the image already has (node is 1000 in the node images) gets
# that home too. Not root (or the user is root): runs the command as it is.
set -euo pipefail

user=${1:-}
[[ $user =~ ^([0-9]+):([0-9]+)$ ]] || { echo "Usage: as-user.sh <uid>:<gid> <command> [<args>...], not '$user'." >&2; exit 1; }
uid=${BASH_REMATCH[1]} gid=${BASH_REMATCH[2]}
shift
[ $# -gt 0 ] || { echo "as-user.sh: no command given." >&2; exit 1; }
if [ "$(id -u)" != 0 ] || [ "$uid" = 0 ]; then exec "$@"; fi

sed -i "/^[^:]*:[^:]*:$uid:/d" /etc/passwd
echo "dev:x:$uid:$gid::${HOME:-/tmp}:/bin/bash" >>/etc/passwd
exec setpriv --reuid="$uid" --regid="$gid" --clear-groups "$@"
