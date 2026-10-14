#!/usr/bin/env bash
# Build, test and publish RxNorm Explorer to GitHub, in one command:
#
#   tools/publish.sh            # publish; tag v1.0.0 if the repository has no tag yet
#   tools/publish.sh v1.1.0     # publish and tag this version
#
# Steps:
#   1. checks that node, docker, git and gh are ready;
#   2. runs the unit tests and checks the loader script's syntax;
#   3. builds the image with NLM's newest prescribable release and runs the whole bundle on a
#      spare port: it waits for the loader, then asks the app for RXCUI 861025 and expects
#      the ingredient metformin (6809); the test stack and its data are then removed;
#   4. commits, creates the public repository datagodzilla/rxnorm-explorer if it is missing,
#      pushes main and the version tag.
# GitHub Actions then builds the image for Intel and Apple Silicon, publishes it to
# ghcr.io/datagodzilla/rxnorm-explorer and creates the release with docker-compose.yml.

set -euo pipefail

REPO="datagodzilla/rxnorm-explorer"
SMOKE_PROJECT="rxnorm-explorer-smoke"
SMOKE_PORT="${SMOKE_PORT:-4199}"

cd "$(dirname "$0")/.."
say() { printf '\n==> %s\n' "$*"; }
fail() { printf 'publish: %s\n' "$*" >&2; exit 1; }

say "Checking tools"
command -v node >/dev/null || fail "node is not installed"
command -v git >/dev/null || fail "git is not installed"
command -v gh >/dev/null || fail "gh is not installed: brew install gh"
docker info >/dev/null 2>&1 || fail "Docker is not running: start Docker Desktop"
gh auth status >/dev/null 2>&1 || fail "gh is not logged in: gh auth login -h github.com"

say "Unit tests"
npm test
sh -n docker/load_rxnorm.sh

say "Finding NLM's newest prescribable release"
file="$(curl -fsS https://www.nlm.nih.gov/research/umls/rxnorm/docs/rxnormfiles.html \
  | grep -oE 'RxNorm_full_prescribe_[0-9]{8}\.zip' | sort -u \
  | awk '{d=substr($0,23,8); print substr(d,5,4) substr(d,1,4), $0}' | sort | tail -n 1 | cut -d' ' -f2)"
[ -n "$file" ] || fail "no prescribable release found on NLM's page"
echo "$file"

say "Building the image and running the bundle on port $SMOKE_PORT"
smoke() { PORT="$SMOKE_PORT" docker compose -p "$SMOKE_PROJECT" "$@"; }
cleanup() { smoke down -v --remove-orphans >/dev/null 2>&1 || true; }
trap cleanup EXIT
smoke build --build-arg RXNORM_PRESCRIBE_FILE="$file"
smoke up -d db app
smoke up loader
[ "$(docker inspect -f '{{.State.ExitCode}}' "$(smoke ps -aq loader)")" = "0" ] || fail "the loader failed; see the output above"

say "Asking the app for RXCUI 861025"
answer=""
for _ in $(seq 1 30); do
  answer="$(curl -fsS "http://127.0.0.1:$SMOKE_PORT/api/concept-path?rxcui=861025" 2>/dev/null || true)"
  [ -n "$answer" ] && break
  sleep 2
done
grep -q '"tty":"IN"' <<<"$answer" || fail "no ingredient in the app's answer: ${answer:0:300}"
grep -q '"rxcui":6809' <<<"$answer" || fail "the ingredient is not metformin (6809): ${answer:0:300}"
echo "861025 -> metformin (6809): the bundle works"
cleanup
trap - EXIT

say "Committing"
[ -d .git ] || git init -b main
git add -A
if git diff --cached --quiet; then
  echo "nothing new to commit"
else
  git commit -m "feat: RxNorm Explorer with Docker bundle and monthly RxNorm updates"
fi

say "Pushing to github.com/$REPO"
if ! gh repo view "$REPO" >/dev/null 2>&1; then
  gh repo create "$REPO" --public --source=. --remote=origin \
    --description "Explore RxNorm locally: term-type paths to the ingredient, drug-level graphs with SQL, RxNav-style browser"
fi
git remote get-url origin >/dev/null 2>&1 || git remote add origin "https://github.com/$REPO.git"
git push -u origin main

tag="${1:-}"
if [ -z "$tag" ] && [ -z "$(git tag --list 'v*')" ]; then tag="v1.0.0"; fi
if [ -n "$tag" ]; then
  [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "the version must look like v1.2.3"
  git tag "$tag"
  git push origin "$tag"
fi

say "Done"
echo "Builds:   https://github.com/$REPO/actions"
echo "Image:    ghcr.io/$REPO (after the Actions run, about 10 minutes)"
echo "Release:  https://github.com/$REPO/releases/latest"
echo "First time only: if 'docker pull ghcr.io/$REPO' asks you to log in, open"
echo "https://github.com/users/datagodzilla/packages/container/rxnorm-explorer/settings"
echo "and set the package visibility to Public."
