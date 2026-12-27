# Booster Pack 3D Models

Drop your downloaded or Blender-edited `.glb` / `.gltf` booster pack models into this folder (`frontend/public/models/booster/`).

## Expected Default File
- `booster_pack.glb` — Primary booster pack mesh (e.g., Hasan Ajami's Sketchfab TCG Booster Pack).

## Notes
- Draco-compressed `.glb` files are supported automatically via `/draco/`.
- Configure the filename, scale, rotation, and foil material overrides in `frontend/src/booster/boosterConfig.ts`.
- If `booster_pack.glb` is not present yet, the simulator renders a procedural foil booster pack fallback so you can test immediately.

## Custom pack artwork (optional, not committed)
Put your own image or animated GIF in `frontend/public/models/booster/images/` and name it `booster_image` with one of
these extensions (checked in this order): `png`, `jpg`, `jpeg`, `webp`, `gif`.

- On the `.glb` pack it fills the inner window only (`packWindowMaterial` in `boosterConfig.ts`); on the procedural fallback it replaces the whole front.
- The small K icon, title and subtitle are drawn over the image; turn any of them off with `packOverlay` in `boosterConfig.ts`.
- A portrait image (about 2:3, e.g. 1024x1536) fits best; other shapes are centre-cropped to fill.
- If no file is present, the generated wrapper is used.
- The `images/` folder is listed in `.gitignore`, so your artwork stays local. Reload the page after adding or changing it.

## Opening animation (optional tweaks)
`opening`, `reveal` and `finalGlow` in `frontend/src/booster/boosterConfig.ts` control how the pack opens:
- `opening.tearHeight` / `opening.tearJaggedness` — where the top of the pack rips off and how jagged the edge is.
- `opening.stackPeek` — how much of the cards stacked behind the front card peeks out (0 = a single card).
- `reveal` — the special reveal of rare cards: `maxTier` (cards with tier ≤ this start face-down and get their own glow and reveal, 10 = T1-T10; a pack with no such card has no special reveal, a pack with several reveals each one separately; 0 turns it off), `enabled`, `minIntensity` (strength for the lowest tier; tier 1 is always full), `curve` (higher keeps the big effects for the rarest tiers), `cameraShake`, `speed`.
- `finalGlow` — the tier-coloured glow around the face-down rare cards: `enabled`, `idleGlow` (glow strength in the line-up while the mouse is away), `embers`.
