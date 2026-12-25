#!/bin/sh
# Build and publish dist/ and docs/github/ to the gh-pages branch of whiterabbit74/slovobeg (sources stay private).
set -e
cd "$(dirname "$0")/.."
npm run build
touch dist/.nojekyll
D=$(mktemp -d)
cp -R dist/. "$D"
# the GitHub page: README and its pictures (docs/cover.jpg is also the link preview image)
mkdir -p "$D/docs"
cp docs/github/*.jpg docs/github/*.webp "$D/docs/"
cp docs/github/README*.md "$D/"
REV=$(git rev-parse --short HEAD)
cd "$D"
git init -q -b gh-pages
git add -A
git commit -qm "Deploy $REV"
git push -q -f https://github.com/whiterabbit74/slovobeg.git gh-pages
echo "https://whiterabbit74.github.io/slovobeg/"
