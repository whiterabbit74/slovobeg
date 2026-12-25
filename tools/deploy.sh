#!/bin/sh
# Build and publish only dist/ to the gh-pages branch of whiterabbit74/slovobeg (sources live in main).
set -e
cd "$(dirname "$0")/.."
npm run build
touch dist/.nojekyll
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT
cp -R dist/. "$D"
REV=$(git rev-parse --short HEAD)
cd "$D"
git init -q -b gh-pages
git add -A
git commit -qm "Deploy $REV"
git push -q -f https://github.com/whiterabbit74/slovobeg.git gh-pages
echo "https://whiterabbit74.github.io/slovobeg/"
