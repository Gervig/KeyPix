import { describe, expect, it } from "vitest";
import { cardContextOf, cleanContextInput, contextInputProblem, contextRenames, withContext } from "./contextRename";

describe("context rename helpers", () => {
  it("reads and replaces the last bracketed context", () => {
    expect(cardContextOf("Link (Zelda)")).toBe("Zelda");
    expect(cardContextOf("Sandy (Sandy) (SDV)")).toBe("SDV");
    expect(cardContextOf("Pikachu")).toBe("");
    expect(withContext("Link (Zelda)", "TLoZ")).toBe("Link (TLoZ)");
    expect(withContext("Sandy (Sandy) (SDV)", "Stardew")).toBe("Sandy (Sandy) (Stardew)");
  });
  it("cleans typed input", () => {
    expect(cleanContextInput("  (Hyrule   Saga) ")).toBe("Hyrule Saga");
    expect(contextInputProblem("   ")).not.toBe("");
    expect(contextInputProblem("A (B)")).not.toBe("");
    expect(contextInputProblem("(Zelda)")).toBe("");
  });
  it("lists the renames for exactly the cards of the context", () => {
    const names = ["Link (Zelda)", "Navi (Zelda II)", "Zelda Two (Zelda)", "Pikachu", ""];
    expect(contextRenames(names, "Zelda", "TLoZ")).toEqual([["Link (Zelda)", "Link (TLoZ)"], ["Zelda Two (Zelda)", "Zelda Two (TLoZ)"]]);
    expect(contextRenames(names, "Zelda", "Zelda")).toEqual([]);
  });
});
