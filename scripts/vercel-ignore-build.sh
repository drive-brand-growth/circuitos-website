#!/usr/bin/env bash
#
# Vercel "Ignored Build Step" — the cost scalpel, versioned in-repo.
#
# Production for usecircuitos.com is the droplet docker container, NOT Vercel.
# If a Vercel project is connected to this repo it exists for previews at
# most — and previews are what ran the bill to $200. Operator law
# (2026-07-11): only `main` builds, and only when real code changed.
#   exit 0 → SKIP the build (no deploy, no cost)
#   exit 1 → BUILD
set -u

REF="${VERCEL_GIT_COMMIT_REF:-}"

# 1) Non-main branches skip, except the method site preview branch.
#    That exception is what lets this pull request produce a Vercel preview.
#    Other branches still skip, so a merge does not open previews for every ref.
if [ "$REF" != "main" ]; then
  case "$REF" in
    cursor/circuit-method-site-2a65)
      echo "vercel-ignore: build preview for the method site ($REF)"
      exit 1
      ;;
    cursor/spacing-motion-mono-ea0e)
      echo "vercel-ignore: build preview for spacing and motion ($REF)"
      exit 1
      ;;
    cms/*)
      echo "vercel-ignore: build CMS branch preview ($REF)"
      exit 1
      ;;
    feat/usecircuitos-301)
      echo "vercel-ignore: build preview for the usecircuitos.com 301 ($REF)"
      exit 1
      ;;
    *)
      echo "vercel-ignore: skip branch $REF"
      exit 0
      ;;
  esac
fi

# 2) On main → build only if something other than docs/markdown changed.
#    Fail OPEN to a build if the diff can't be computed.
if git rev-parse HEAD^ >/dev/null 2>&1; then
  NON_DOC="$(git diff --name-only HEAD^ HEAD 2>/dev/null | grep -vE '(\.md$|^docs/)' | head -1)"
  if [ -z "$NON_DOC" ]; then
    echo "vercel-ignore: skip — main commit touches only docs/markdown"
    exit 0
  fi
fi

echo "vercel-ignore: build — main + real code"
exit 1
