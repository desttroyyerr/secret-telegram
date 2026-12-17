#!/usr/bin/env bash
# Static build for GitHub Pages / Cloudflare Pages: vite does not copy public/ (copyPublicDir: false), build.js mirrors
# the bundle into it instead, so the static assets (icons, manifests, fonts, stickers) are taken from it here,
# without the previous bundle's top-level scripts and pages
set -euo pipefail
cd "$(dirname "$0")/.."
# .env carries no api keys: they come from the host's build variables (my.telegram.org's own for this app)
if [ -z "${VITE_API_ID:-}" ] || [ -z "${VITE_API_HASH:-}" ]; then
  echo 'VITE_API_ID / VITE_API_HASH are not set in the build environment' >&2
  exit 1
fi
pnpm install --frozen-lockfile
pnpm run generate-changelog || true
pnpm exec vite build
cd public
find . -type f -print0 | while IFS= read -r -d '' f; do
  if [ "$(dirname "$f")" = "." ] && echo "$f" | grep -qE '\.(js|map|css|html)$'; then continue; fi
  [ -e "../dist/$f" ] || { mkdir -p "../dist/$(dirname "$f")"; cp "$f" "../dist/$f"; }
done
touch ../dist/.nojekyll
