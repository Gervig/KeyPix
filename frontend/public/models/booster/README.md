# Booster Pack 3D Models

Drop your downloaded or Blender-edited `.glb` / `.gltf` booster pack models into this folder (`frontend/public/models/booster/`).

## Expected Default File
- `booster_pack.glb` — Primary booster pack mesh (e.g., Hasan Ajami's Sketchfab TCG Booster Pack).

## Notes
- Draco-compressed `.glb` files are supported automatically via `/draco/`.
- Configure the filename, scale, rotation, and foil material overrides in `frontend/src/booster/boosterConfig.ts`.
- If `booster_pack.glb` is not present yet, the simulator renders a procedural foil booster pack fallback so you can test immediately.
