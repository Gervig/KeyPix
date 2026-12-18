import { describe, expect, it } from "vitest";
import { composeCardName } from "./boardApi";

describe("composeCardName", () => {
  it("wraps the context in brackets", () => {
    expect(composeCardName("Link", "Zelda")).toBe("Link (Zelda)");
    expect(composeCardName(" Link ", "")).toBe("Link");
  });

  it("accepts a context that already has its own wrapping brackets", () => {
    expect(composeCardName("Link", "(Zelda)")).toBe("Link (Zelda)");
    expect(composeCardName("Link", "( Zelda )")).toBe("Link (Zelda)");
  });

  it("keeps brackets that belong to the context itself balanced", () => {
    expect(composeCardName("Link", "Zelda (2019)")).toBe("Link (Zelda (2019))");
    expect(composeCardName("Link", "(A) and (B)")).toBe("Link ((A) and (B))");
  });
});
