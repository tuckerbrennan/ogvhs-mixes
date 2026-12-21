# Design decisions

## 2026-12-21: Dev environment for mixes.ogvhs.com
- **Dev hostname is `mixes-dev.ogvhs.com`, not `dev.mixes.ogvhs.com`.** The existing `*.ogvhs.com` certificate covers it with no new certificate. *Test:* the Dev site loads over HTTPS with no certificate warning.
- **Dev serves audio from the Prod bucket** (read-only, `audio/*` only) instead of copying 7 GB. *Test:* mixes play and seek on Dev.
- **Dev uses the Prod comments API.** The comments Lambda has Prod's address built in, so signing in from Dev sends you back to the Prod site, and comments posted on Dev are real Prod comments. *Test:* be aware that test comments are visible on Prod.
- **Dev is hidden from search engines** (deploy rewrites `robots.txt` to disallow everything).
- **Deploys use GitHub Actions with an AWS role scoped to this repo** (`ogvhs-mixes-github-deploy`), no stored AWS keys. It can only write these two site buckets and invalidate these two CloudFront distributions.
- **Deploys never touch `audio/` or `_build/`** in either bucket.

## 2026-12-21: New mixes go through the repo
- **Only audio is uploaded straight to S3** (the shared Prod `audio/` folder). Everything else is committed to `site/` and deployed Dev → Prod. The steps are in `CLAUDE.md`, so any Claude session follows them.
- **The Prod deploy stops if the Prod bucket has pages that aren't in the repo**, so a direct upload can't be silently deleted. *Test:* the first Prod deploy should pass (the repo matches today's Prod).

## 2026-12-21: Deploy role accepts GitHub's newer sign-in format
- GitHub Actions now identifies repos as `repo:tuckerbrennan@<id>/ogvhs-mixes@<id>:...`. The AWS role `ogvhs-mixes-github-deploy` accepts both that format and the older `repo:tuckerbrennan/ogvhs-mixes:...`. This change is in AWS only; nothing in the repo changed for it.
