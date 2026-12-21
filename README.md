# ogvhs-mixes
mixes.ogvhs.com

## What's here

Snapshot of the live mixes.ogvhs.com, imported from production on 2026-12-21.

- `site/`: the static site as served from S3 bucket `ogvhs-mixes-site-242088067567` through CloudFront distribution `E1DEU484RXU0A4`. Audio (`audio/`, about 7 GB) and the bucket's `_build/` backups are not in git.
- `lambda/comments/`: the `ogvhs-mixes-comments` Lambda (Node 22, us-east-2), routed at `/api/*`. Its secrets live in AWS (Secrets Manager / env vars), not here.

This is the generated output. The generator that builds these pages (if any) still lives on the build machine.

## Environments and deploys
- Dev: https://mixes-dev.ogvhs.com (S3 `ogvhs-mixes-dev-site-242088067567`, CloudFront `E3KLQYG69FLKV2`). Push to `main` deploys here.
- Prod: https://mixes.ogvhs.com. Actions → "Deploy site" → Run workflow → target `prod`.

See `REQUIREMENTS.md` and `DESIGN_DECISIONS.md`.
