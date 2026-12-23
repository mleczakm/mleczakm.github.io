#!/bin/sh
# Copy the publishable site into one directory (default: _site) for GitHub Pages.
# Run after scripts/build.py and the blog build; sources, scripts and tooling stay out.
set -eu
cd "$(dirname "$0")/.."
out="${1:-_site}"
rm -rf "$out"
mkdir -p "$out"
for path in index.html en platnosci-blik aplikacje blog assets og-image.png robots.txt sitemap.xml llms.txt; do
  test -e "$path" || { echo "missing $path — run scripts/build.py and the blog build first" >&2; exit 1; }
  cp -R "$path" "$out/"
done
echo "Assembled $(find "$out" -type f | wc -l) files in $out"
