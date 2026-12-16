import * as THREE from "three";
import data from "./diceFaces.json";

export type DieKey = "d4" | "d6" | "d8" | "d10" | "d12" | "d20";
export const DICE: DieKey[] = ["d4", "d6", "d8", "d10", "d12", "d20"];
export const DIE_SIDES: Record<DieKey, number> = { d4: 4, d6: 6, d8: 8, d10: 10, d12: 12, d20: 20 };
/** Node name inside the GLB. */
export const DIE_NODE: Record<DieKey, string> = { d4: "Cone", d6: "d6", d8: "d8", d10: "d10", d12: "d12", d20: "d20" };

type RawFace = { normal: number[]; number: number | null; twist?: number; vertex?: number[] };
type RawDie = { sides: number; center?: number[]; faces: RawFace[] };

/**
 * Face table (see diceFaces.json): unit normals in the die's mesh space with the node scale applied and
 * node rotation removed. d4: `number` is the number at the VERTEX opposite that face (the corner pointing
 * up when the die rests on that face, which is how a d4 is read).
 */
export function facesOf(die: DieKey): { normal: THREE.Vector3; number: number | null; twist: number; vertex: THREE.Vector3 | null }[] {
  const raw = (data.dice as unknown as Record<string, RawDie>)[DIE_NODE[die]];
  return raw.faces.map((face) => ({ normal: new THREE.Vector3(...face.normal), number: face.number, twist: face.twist ?? 0, vertex: face.vertex ? new THREE.Vector3(...face.vertex) : null }));
}

/**
 * Direction (in die space) that must face the camera to show `value`, and the twist (degrees, about the view axis)
 * that makes the glyph read upright.
 */
export function orientationForValue(die: DieKey, value: number): { direction: THREE.Vector3; twist: number } {
  const face = facesOf(die).find((candidate) => candidate.number === value);
  if (!face) throw new Error(`No ${die} face is calibrated for ${value}`);
  return { direction: die === "d4" ? (face.vertex ?? face.normal.clone().negate()).clone() : face.normal.clone(), twist: face.twist };
}

/** True geometric center of the die (mean of the face centers, node scale applied). Spin the die around this, not the bounding box. */
export function centerOf(die: DieKey): THREE.Vector3 | null {
  const raw = (data.dice as unknown as Record<string, RawDie>)[DIE_NODE[die]];
  return raw.center ? new THREE.Vector3(...raw.center) : null;
}
