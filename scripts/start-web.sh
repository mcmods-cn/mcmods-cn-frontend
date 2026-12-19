#!/bin/sh
set -eu
marker="${FRONTEND_DRAIN_FILE:-/tmp/mcmods-draining}"
case "$marker" in
  /tmp/mcmods-draining|/run/mcmods/draining) rm -f -- "$marker" ;;
  *) echo "Unsupported container drain marker" >&2; exit 1 ;;
esac
exec "$@"
