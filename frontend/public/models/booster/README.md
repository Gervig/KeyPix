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

- It replaces the generated KeyPix wrapper on the pack (works for the `.glb` model and the procedural fallback).
- A portrait image (about 2:3, e.g. 1024x1536) fits best; other shapes are centre-cropped to fill.
- If no file is present, the generated wrapper is used.
- The `images/` folder is listed in `.gitignore`, so your artwork stays local. Reload the page after adding or changing it.
