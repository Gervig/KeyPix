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
- A GIF plays on the pack (also in the ring). Its frames are kept at the size the pack shows them, and a long GIF is shrunk to stay within a memory budget, so keep GIFs to a reasonable size.
- If no file is present, the generated wrapper is used.
- The `images/` folder is listed in `.gitignore`, so your artwork stays local. Reload the page after adding or changing it.
- `booster_image` is the picture of the **default** pack. The other packs have their own file names, see below.

## Booster packs (the pack selection)
The simulator starts with a ring of packs. Turn it with the left / right arrow keys (or `A` / `D`), the side buttons, the mouse wheel,
by dragging, or by clicking a pack at the side; pick the pack in front with `Space` / `Enter`, the button, or a click on it.
The "All packs" button in the top left (or `Backspace`, while a pack is open) goes back to the ring, standing on the pack you opened last
(it is also remembered the next time you visit). When a pack is opened, the button at the bottom ("Choose next pack", or `Space`) goes
back to the ring as well, standing on the pack you just opened. Set `afterOpening: "samePack"` to get a new sealed pack of the same
kind there instead ("Next pack"). With only one pack there is no ring, so a new pack of it is shown.

Everything about the packs is in `frontend/src/booster/boosterPacksConfig.ts`:

| Pack | Cards it is drawn from | Name (config) | Image file in `images/` |
| --- | --- | --- | --- |
| Default | every card on the board | `default.name` = "Default Booster Pack" | `booster_image` |
| Random | the board cards **and all TODO cards** (a TODO card is not on the board, so it is worth 0 points) | `random.name` = "Random Booster Pack" | `random_booster_image` |
| Context group, board (category 1) | the board cards **and the TODO cards** (`contextBoard.includeTodo`, on) of each context group with at least `contextBoard.minCardsOnBoard` (10) cards on the board; only cards on the board count for that minimum | `contextBoard.name` = "{context} Booster Pack" | `<context>_booster_image` |
| Context group, all (category 2) | all cards (board and TODO) of each context group with at least `contextAll.minCards` (10) cards in total, of which at least `contextAll.minCardsOnBoard` (1) is on the board | `contextAll.name` = "{context} Booster Pack" | `<context>_booster_image` |

- Names, titles and subtitles can use `{context}`, `{CONTEXT}` (upper case), `{cards}` (cards per pack), `{board}`, `{todo}` and `{pool}` (the number of cards the pack is drawn from).
- Which cards a context pack gets from its pool is set with `draw` (per category; the default and random packs always draw `"random"`):
  - `"random"`: every card of the pool is equally likely, and a card is in a pack at most once.
  - `"rare"` (the default): the better a card's tier, the less likely it is to be in the pack, and cards of the lower tiers can be in the same pack more than once (copies are lined up next to each other). Tier 1 is the best, TODO cards count as the lowest tier. The settings are in `rare`: `rarestOdds` (how likely tier 1 is compared with the lowest tier, 0.1 = ten times less likely, 1 = just as likely, in between it changes smoothly), `repeatShare` (which tiers can repeat, counted from the lowest tier up: 0.5 = the lower half, 0 = none, 1 = all; the better tiers never show up twice) and `maxCopies` (how many copies of one card a pack can hold).
- The random pack is only there when the board has TODO cards (otherwise it would be a copy of the default pack).
- A context group that already has a category 1 pack is skipped in category 2 (`contextAll.skipGroupsOfBoardCategory`); set it to `false` to get both packs for such a group.
- Cards without a context ("No context") get no pack of their own unless `includeNoContext` is `true`.
- The context packs follow `contextSort` (the same options as the sorting on the edit page, alphabetical by default), category 1 first, after the default and random packs. Every pack kind can be switched off with `enabled: false`.
- A context pack gets its picture in this order: your file `images/<context>_booster_image.(png|jpg|jpeg|webp|gif)`, then the artwork of the highest tier card of that context group on the board (`useCardArt`, an animated GIF plays on the pack like it does on the card), then the generated wrapper (in a colour picked from the context name). Characters that are not allowed in file names (`\ / : * ? " < > |`) are written as `_`, so `Star Wars: Rebels` is `Star Wars_ Rebels_booster_image.png`. Write the context exactly as it appears in the card names; Linux hosts care about upper and lower case.
- The random pack uses `images/random_booster_image.*` and otherwise the generated wrapper, like the default pack.
- What is drawn over a picture (K icon, title, subtitle) is set per pack kind with `overlay` in `boosterPacksConfig.ts`, on top of the global `packOverlay` in `boosterConfig.ts`.
- `ripOnSelect: true` tears the pack open right after it is picked, `rememberLastPack: false` always starts on the first pack.
- `ring` has the look of the ring: `spacing`, `slots` (how many packs fit around the circle; with more packs the ones at the back are hidden), `rise`, `sideTurn`, `backDim`, `focusScale`, `turnSpeed` and the camera `view`.
- The pictures of TODO cards are looked up when a pack that contains them is opened, so a big TODO list does not cause thousands of image lookups.

## Opening animation (optional tweaks)
`opening`, `reveal` and `finalGlow` in `frontend/src/booster/boosterConfig.ts` control how the pack opens:
- `opening.tearHeight` / `opening.tearJaggedness` — where the top of the pack rips off and how jagged the edge is.
- `opening.stackPeek` — how much of the cards stacked behind the front card peeks out (0 = a single card).
- `reveal` — the special reveal of rare cards: `maxTier` (cards with tier ≤ this start face-down and get their own glow and reveal, 10 = T1-T10; a pack with no such card has no special reveal, a pack with several reveals each one separately; 0 turns it off), `enabled`, `minIntensity` (strength for the lowest tier; tier 1 is always full), `curve` (higher keeps the big effects for the rarest tiers), `cameraShake`, `speed`.
- `finalGlow` — the tier-coloured glow around the face-down rare cards: `enabled`, `idleGlow` (glow strength in the line-up while the mouse is away), `embers`.
