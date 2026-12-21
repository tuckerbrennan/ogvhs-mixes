# mixes.ogvhs.com requirements

Running list of requirements for the DJ OGVHS mixes site. Last updated 2026-12-21.

## Playback
- Mixes play in the browser at full quality (lossless where the source is lossless).
- **AirPlay:** an AirPlay button appears in Safari when an AirPlay device is available.
- **Chromecast:** a Cast button sends the current mix (audio, title, cover art) to Chromecast devices using Google's Default Media Receiver.
- **Lock-screen and headset controls:** title, artist, cover art, play/pause and seek on phone lock screens and Bluetooth headsets (Media Session API).

## Content
- Each mix has a title, cover art, description, tags and its own page (`/mix/<slug>/`).
- Mixes can be grouped by tag (`/tag/<tag>/`).
- Explicit and clean versions of a mix can exist side by side (for example, Festive as Fuck (Explicit) now, Festive AF (Clean) later).
- Listeners can comment on mixes (comments API on `/api/*`).

## Source and environments
- This repo is the source of truth for the site's code and pages.
- Audio files live in S3 (`audio/`), not in git.
- Two environments only (single-user site; no Test environment):
  - **Dev:** https://mixes-dev.ogvhs.com, deployed automatically on every push to `main`. Hidden from search engines.
  - **Prod:** https://mixes.ogvhs.com, deployed only by manually running the "Deploy site" workflow with target `prod`.
- Dev plays the same audio as Prod. It does not hold its own copy.
- New mixes are added through this repo (see `CLAUDE.md`); only audio is uploaded directly to S3.
