import { describe, expect, it } from "vitest";
import { seededRandom } from "./random";

describe("seededRandom", () => {
  function expectValues(seed: string, expected: number[]) {
    const random = seededRandom(seed);
    expected.forEach((value) => expect(random()).toBeCloseTo(value, 9));
  }

  it("matches the Maze Run pinning values", () => {
    expectValues("123456", [0.6548788499, 0.8936663133, 0.6223290327, 0.1374388053]);
    expectValues("987654", [0.5083691450, 0.2073538566, 0.5737319421, 0.8230556562]);
    expectValues("", [0.6112444522, 0.4935242918, 0.7740248835, 0.4122861116]);
  });
});
