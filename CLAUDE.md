# ogvhs-mixes: instructions for Claude

This repo is the source of truth for https://mixes.ogvhs.com. **Never upload site pages, art, `mixes.json`, `sitemap.xml` or anything else outside `audio/` straight to the Prod bucket.** Every change goes through this repo: Dev first, then Prod.

## Adding a new mix
1. **Audio** (the only direct S3 upload): convert or copy it the same way existing mixes are served (see `site/mixes.json` for formats; keep lossless sources lossless) and upload it to `s3://ogvhs-mixes-site-242088067567/audio/<slug>.<ext>`. Dev and Prod both play audio from that one place.
2. **Pages, in `site/`**, following an existing mix as the template:
   - `site/art/<slug>.jpg` (cover art)
   - `site/mix/<slug>/index.html` (copy a recent mix page and change title, description, art, audio, tags, dates, meta and Open Graph tags)
   - add the entry to `site/mixes.json`
   - add the mix card to `site/index.html` and to each `site/tag/<tag>/index.html` it belongs to (create new tag pages and list them in `site/tags/index.html`)
   - add the page to `site/sitemap.xml`
   - check `site/embed/` and `site/oembed/` for per-mix files and add them if existing mixes have them
3. Commit on a branch, open a PR, merge to `main`. That deploys to **Dev** (https://mixes-dev.ogvhs.com) automatically. Check the mix plays there.
4. **Prod only when Tucker says so:** run the "Deploy site" workflow with target `prod` (`gh workflow run deploy.yml -f target=prod`).

## Deploy safety
The Prod deploy refuses to run if the Prod bucket has files (outside `audio/` and `_build/`) that are not in `site/`. That means someone uploaded directly. Copy those files into `site/` and commit them first; never bypass the check.

Read `REQUIREMENTS.md` and `DESIGN_DECISIONS.md` before changing behavior, and log new build-time decisions in `DESIGN_DECISIONS.md`.

## Merging
Tucker has authorized Claude to merge its own PRs in this repo (2026-12-21). Once a PR is ready, mark it ready for review and merge it; merging to `main` deploys to Dev. This does not extend to Prod deploys, which still need Tucker's say-so.
