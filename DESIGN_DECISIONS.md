# Design decisions

## 2026-12-21: Dev environment for mixes.ogvhs.com
- **Dev hostname is `mixes-dev.ogvhs.com`, not `dev.mixes.ogvhs.com`.** The existing `*.ogvhs.com` certificate covers it with no new certificate. *Test:* the Dev site loads over HTTPS with no certificate warning.
- **Dev serves audio from the Prod bucket** (read-only, `audio/*` only) instead of copying 7 GB. *Test:* mixes play and seek on Dev.
- **Dev uses the Prod comments API.** The comments Lambda has Prod's address built in, so signing in from Dev sends you back to the Prod site, and comments posted on Dev are real Prod comments. *Test:* be aware that test comments are visible on Prod.
- **Dev is hidden from search engines** (deploy rewrites `robots.txt` to disallow everything).
- **Deploys use GitHub Actions with an AWS role scoped to this repo** (`ogvhs-mixes-github-deploy`), no stored AWS keys. It can only write these two site buckets and invalidate these two CloudFront distributions.
- **Deploys never touch `audio/` or `_build/`** in either bucket.
