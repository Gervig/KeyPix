import { describe, expect, it } from "vitest";
import { DICE, DIE_SIDES, facesOf, orientationForValue } from "./diceFaces";

describe("dice face table", () => {
  for (const die of DICE) {
    it(`${die} has every number 1..${DIE_SIDES[die]} exactly once on unit-length faces`, () => {
      const faces = facesOf(die);
      expect(faces).toHaveLength(DIE_SIDES[die]);
      expect(faces.map((face) => face.number).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual(
        Array.from({ length: DIE_SIDES[die] }, (_, index) => index + 1),
      );
      faces.forEach((face) => expect(face.normal.length()).toBeCloseTo(1, 2));
    });
    it(`${die} can orient every value`, () => {
      for (let value = 1; value <= DIE_SIDES[die]; value += 1) {
        expect(orientationForValue(die, value).direction.length()).toBeGreaterThan(0.9);
      }
    });
  }
});
