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

## 2027-01-01: Arch Rivals Remastered
- **Title and slug:** "Arch Rivals Remastered" (`arch-rivals-remastered`), matching Mixcloud. It's a separate mix from the original Arch Rivals, which stays. *Test:* both mixes show on the home page.
- **Audio:** 192k AAC `.m4a` plus 128k "lite" version, both encoded from the 48 kHz WAV and resampled to 44.1 kHz, same as every other mix on the site.
- **Tags:** Mixcloud has none, so it uses the original Arch Rivals tags (Hip Hop, Battle rap, Dancehall, Mumble rap, Rap).
- **Description:** Mixcloud's, "Sometimes ya gotta hit it twice". No tracklist (Mixcloud has none).
- **Cover:** the portrait NES-box source is fit into a square on the site's dark background for thumbnails, not cropped. The full cover is also on the mix page, styled as a tilted NES box (flattens on hover; no tilt for reduced-motion users) and links to the full-size image at `/art/full/arch-rivals-remastered.jpg`. *Test:* the box looks right on phone and desktop.

## 2027-01-01: New Year New Us
- Two identical copies of the WAV were in Drive's Mixes folder; used the newer one (18:27 upload).
- Cover, description, and tags (Mash Ups, Hip Hop, Gangsta rap, Alternative rock) come from Mixcloud. No tracklist on Mixcloud.
- Audio encoded the same as every other mix (192k full, 128k lite AAC at 44.1 kHz).
