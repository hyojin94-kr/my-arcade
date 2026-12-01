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
# Supabase CLI batches the migration and its history row in the same transaction.
sed '/^begin;$/d; /^commit;$/d' "$root/docs/sql/arcade-core-multi-game.draft.sql" > "$stack/supabase/migrations/20261201000800_arcade_multi_game.sql"
sed '/^begin;$/d; /^commit;$/d' "$root/docs/sql/lifeline.draft.sql" > "$stack/supabase/migrations/20261201000900_lifeline.sql"
sed '/^begin;$/d; /^commit;$/d' "$root/docs/sql/lifeline-release/20261201001000_lifeline_intent.sql" > "$stack/supabase/migrations/20261201001000_lifeline_intent.sql"
install -m 0644 "$root/docs/sql/lifeline-release/edge/lifeline-intent/index.ts" "$stack/supabase/functions/lifeline-intent/"
