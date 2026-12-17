#!/usr/bin/env bash
set -euo pipefail

if [[ -x "$HOME/.local/opt/node-v24.16.0-linux-x64/bin/node" ]]; then
  export PATH="$HOME/.local/opt/node-v24.16.0-linux-x64/bin:$PATH"
fi

node -e 'if (process.platform !== "linux" || process.arch !== "x64" || Number(process.versions.node.split(".")[0]) !== 24) process.exit(1)' ||
  { echo "Install Linux x86-64 Node.js 24 and npm inside the selected WSL distribution." >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf -- "${work:?}"' EXIT
cd "$work"
tar -xf "$1"

export NEXT_PUBLIC_SPILL_BASE_PATH=/vladcapa SPILL_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
export BETTER_AUTH_URL=https://vegasoftware.ro/vladcapa SPILL_MODE=live
unset DATABASE_URL BETTER_AUTH_SECRET RESEND_API_KEY SPILL_EMAIL_FROM
npm ci --no-audit --no-fund
npm run build

web=apps/web
release=$web/.next/standalone
test -f "$release/$web/server.js"
test -f "$release/docs/ai-moderation.md"
mkdir -p "$release/$web/.next"
cp -r "$web/public" "$release/$web/"
cp -r "$web/.next/static" "$release/$web/.next/"
release=$(realpath "$release")
while IFS= read -r -d '' link; do
  target=$(realpath -e "$link")
  if [[ "$target" != "$release/"* ]]; then
    echo "Production symlink points outside the bundle: ${link#"$release/"}" >&2
    exit 1
  fi
  if [[ -d "$target" && -n $(find "$target" -type l -print -quit) ]]; then
    echo "Production symlink refers to a directory containing links: ${link#"$release/"}" >&2
    exit 1
  fi
  rm -- "$link"
  cp -pR -- "$target" "$link"
done < <(find "$release" -type l -print0)
find "$release" -type f -name '*.map' -delete
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C "$release" -cf - . | gzip -n > "$2"
