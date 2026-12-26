# Your own booster sound effects

Drop audio files in this folder (`wav`, `mp3` or `ogg`) and name them after the sound they replace. Anything you
leave out keeps the generated default from `../default/`. Files in this folder are git-ignored (only this README is
tracked). Reload the page after adding a file.

Example: `pack_tear.mp3` replaces the sound of the pack ripping open.

| Name | When it plays |
|---|---|
| `pack_appear` | A new pack shows up (after "Next pack") |
| `pack_crinkle` | The foil crinkles as the rip starts |
| `pack_tear` | The top tears off |
| `cards_slide` | The cards slide up out of the pack |
| `pack_drop` | The empty pack falls away |
| `stack_land` | The stack settles in front of you |
| `card_next` / `card_prev` | Browsing forward / back with A, D, the arrows or the side buttons |
| `lineup_fan` | The five cards spread out in the line-up |
| `card_inspect` / `card_release` | A card is picked up to inspect / put back |
| `final_glow` | Loops while the face-down final card glows |
| `hover_shimmer` | The mouse moves onto the glowing final card |
| `reveal_charge` | Build-up before the final card flips (its END lines up with the burst, so end it on the peak) |
| `reveal_flip` | The final card turns over |
| `reveal_burst` | The burst when the card is edge-on |
| `reveal_boom` | Low boom, rare cards only |
| `reveal_sparkle` | Sparkles after the burst, uncommon and better |
| `reveal_legendary` | Extra fanfare for the very rarest tiers |
| `reveal_chime` | The settle chime; pitched higher for rarer cards |

Settings (volume, folders, per-sound gain, or turning sound off) are in `frontend/src/booster/boosterConfig.ts` under
`sound`. The speaker button in the top right corner of the stage mutes everything.

The defaults are synthesised by `py frontend/scripts/generate_booster_sounds.py`.
