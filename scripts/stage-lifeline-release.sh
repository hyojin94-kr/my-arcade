#!/usr/bin/env bash
# Copy the reviewed SQL into an explicit, disposable Supabase workdir.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
if [[ $# -ne 1 || ! -f "$1/supabase/config.toml" ]]; then
  printf 'Usage: %s path-to-local-supabase-workdir\n' "$0" >&2
  exit 2
fi
stack=$(cd "$1" && pwd -P)
if [[ "$stack" == "$root" || -f "$stack/supabase/.temp/project-ref" ]]; then
  printf 'Use a separate, unlinked Supabase workdir.\n' >&2
  exit 2
fi
install -d "$stack/supabase/migrations" "$stack/supabase/functions/lifeline-intent"
install -m 0644 "$root"/supabase/migrations/20261201000800_arcade_multi_game.sql "$stack/supabase/migrations/"
install -m 0644 "$root"/supabase/migrations/20261201000900_lifeline.sql "$stack/supabase/migrations/"
install -m 0644 "$root"/supabase/migrations/20261201001000_lifeline_intent.sql "$stack/supabase/migrations/"
install -m 0644 "$root/supabase/functions/lifeline-intent/index.ts" "$stack/supabase/functions/lifeline-intent/"
