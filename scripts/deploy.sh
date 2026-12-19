#!/bin/sh
# Build and publish dist/ to the gh-pages branch of the "origin" remote (GitHub Pages).
# Publishes app code only; personal data lives on the phone and is never in dist/.
set -e
cd "$(dirname "$0")/.."
npm test
npm run build
REMOTE=$(git remote get-url origin)
REV=$(git rev-parse --short HEAD)
TMP=$(mktemp -d)
cp -R dist/. "$TMP"
touch "$TMP/.nojekyll"
cd "$TMP"
git init -q -b gh-pages
git add -A
git -c user.name="$(git -C "$OLDPWD" config user.name || echo deploy)" -c user.email="$(git -C "$OLDPWD" config user.email || echo deploy@localhost)" commit -qm "Deploy $REV"
git push -q -f "$REMOTE" gh-pages
cd - >/dev/null
rm -rf "$TMP"
echo "Published $REV. GitHub Pages updates in about a minute."
