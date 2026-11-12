# Tender

Tender is a planned RTL-first, mobile-first Next.js PWA primarily for Persian-speaking users in Iran. Persian uses Vazirmatn; English uses Inter. The application is for tennis players to discover nearby partners, match through mutual interest, chat, and arrange a game.

This repository contains low-fidelity wireframes, a welcome visual design, and a Persian RTL application page design proposal. A Next.js/NestJS workspace scaffold is prepared with installed, pinned dependencies; no player stories are implemented.

## Continue in another session

Read [HANDOFF.md](HANDOFF.md) for the session summary, approved decisions, completed work, validation limits, and next implementation step.

## Development setup

See [docs/development.md](docs/development.md) for the workspace, libraries, initial installation, environment files, and local database commands. Builds, type checks, and lint have passed; see the development guide for the Webpack fallback needed in the restricted agent sandbox.

## Architecture and development policy

See [codex.md](codex.md) for the self-hosted stack, technology rationale, authentication and PWA decisions, and versioning, compatibility, migration, and recovery policies. These describe the agreed implementation. See [development setup](docs/development.md) for scaffold status and installation steps.

## View the wireframes

Open [wireframes/index.html](wireframes/index.html) in a browser to review all designs. Desktop frames are 1200 × 860 pixels and mobile frames are 390 × 844 pixels, with grayscale shapes and placeholder content.

## Edit in Figma — recommended

The included local Figma plugin creates **native Figma frames, editable text layers, and vector rectangles**, rather than flattening the designs into images.

1. Open the Figma desktop application and a Figma Design file.
2. From **Plugins → Development → Import plugin from manifest…**, select [wireframes/figma-plugin/manifest.json](wireframes/figma-plugin/manifest.json).
3. Run **Tender Wireframes** from the Development plugins menu.
4. The plugin creates a new page named **Tender · Essential wireframes**, containing 24 named frames: eight desktop and sixteen mobile.
5. Edit the text, shapes, positions, and sizes in Figma. To obtain a native `.fig` file, use Figma's **Save local copy** command after import.

Official reference: [Figma's local plugin setup instructions](https://help.figma.com/hc/en-us/articles/360042786733-Create-a-classic-plugin-for-development).

**Format note:** This repository does not contain a native `.fig` file. It contains a Figma plugin that builds native editable designs and SVG exports as a portable alternative. The plugin does not require network access or dependencies. It adds a new page on each run and leaves existing pages unchanged. These are static, manually positioned wireframes, without Auto Layout, reusable components, or prototype interactions. The importer has been checked locally but has not been run inside Figma.

## SVG alternative

Drag any file from [wireframes/svg](wireframes/svg) into a Figma Design canvas. SVG files preserve vector shapes; text handling can differ between importers, so use the plugin above when native editable text is required.

## Included designs

| Frame | Purpose | Proposed Next.js route |
| --- | --- | --- |
| 01 Welcome and sign up | Introduce Tender and create an account | `/signup` |
| 02 Create player profile | Set location, skill, goals, availability, courts, and bio | `/onboarding` |
| 03 Discover players | Filter nearby players and pass or express interest | `/discover` |
| 04 Player details | Review compatibility and express interest | `/players/[id]` |
| 05 Matches and chat | Browse mutual matches and message a player | `/matches`, `/matches/[id]` |
| 06 Games and proposal | Propose a meetup and view confirmed or pending games | `/games` |
| 07 My profile and settings | Edit player information and discovery preferences | `/profile` |
| 08 Supporting states | Mutual-match confirmation, proposal response, empty discovery, and no matches | Modal / inline states |

## Core product rules

- Both players must express interest before a match and chat are available.
- Discovery prioritizes skill, approximate distance, playing goals, and availability.
- A game proposal can be accepted, declined, or answered with another time.
- Pending proposals and confirmed games are separate states.
- Arranging a game does not reserve a tennis court.
- Player details and chat should expose block/report actions; chat should also support unmatching.

## Mobile wireframes

Sixteen mobile frames cover the same product flow at 390 × 844 pixels:

- Welcome and sign up.
- Profile basics and playing preferences, split into two onboarding steps.
- Discover and a dedicated filters view.
- Player details.
- Matches list and a separate conversation view.
- Games list and a full-screen proposal form.
- My profile and a separate settings view.
- Mutual match, proposal response, no nearby players, and no matches states.

Top-level screens use bottom navigation; focused tasks use a back link. The conversation includes a bottom message composer. Forms and controls are stacked for the narrow viewport. Frames show the keyboard-closed state; keyboard handling and scrolling remain implementation work.

Mobile SVG filenames begin with `mobile-`. They appear after the desktop designs in the browser preview and below them on the Figma canvas. Run the updated importer to create a fresh page with both sets; it does not modify previously imported designs.

## Files and regeneration

- `wireframes/svg/`: 24 standalone vector exports (eight desktop and sixteen mobile).
- `wireframes/figma-plugin/`: local importer and manifest.
- `wireframes/screens.json`: generated design data.
- `wireframes/index.html`: browser overview.
- `wireframes/generate.py`: source definitions and export generator.

To modify the source designs, edit `wireframes/generate.py`, then run:

```sh
python3 wireframes/generate.py
```

This overwrites the generated SVGs, JSON, preview, and importer. Changes made in Figma are independent and do not sync back to these files.

## Welcome page visual design

See [designs/welcome/Readme.md](designs/welcome/Readme.md) for the mobile and desktop visual designs, editable Figma importer, vector previews, and Tailwind/shadcn styling mappings.

## Shared visual identity

[Design system](designs/system/Readme.md) documents the preserved palette, Vazirmatn/Inter typography, geometry, and shared JSON/CSS tokens for future designs and implementation.

## Persian application layout and pages

- [Layout and page specification](designs/application/layout.md)
- [Interactive design review board](designs/application/index.html)
- [Editable Figma import instructions](designs/application/Readme.md)

Includes 59 mobile screens and four desktop layout examples using the shared palette and Vazirmatn typography. Install Vazirmatn from Google Fonts for editable Figma text.

## Product backlog

- [Epics and cross-epic decisions](docs/epics.md)
- [All story files](docs/stories/Readme.md) — 93 draft stories across 12 epics, each with acceptance criteria, dependencies, and decisions to settle before implementation.
