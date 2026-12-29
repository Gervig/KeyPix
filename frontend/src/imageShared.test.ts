import { describe, expect, it } from "vitest";
import { gridImageSource } from "./imageShared";

describe("gridImageSource", () => {
  it("shrinks remote images and local uploads through the thumbnail endpoint", () => {
    const remote = gridImageSource("https://example.com/a b.jpg");
    expect(remote.original).toBe("https://example.com/a b.jpg");
    expect(remote.thumb).toContain("/api/v1/images/thumb?url=https%3A%2F%2Fexample.com%2Fa%20b.jpg&size=384");
    const local = gridImageSource("/uploads/card.png");
    expect(local.thumb).toContain("url=%2Fuploads%2Fcard.png");
    expect(local.original).toMatch(/\/uploads\/card\.png$/);
  });

  it("passes the focus point, clamped to the picture", () => {
    expect(gridImageSource("https://example.com/a.jpg", 200, { x: 0.25, y: 1.4 }).thumb).toMatch(/size=200&fx=0\.250&fy=1\.000$/);
  });

  it("leaves other sources alone", () => {
    expect(gridImageSource("data:image/png;base64,AAAA")).toEqual({ original: "data:image/png;base64,AAAA" });
    expect(gridImageSource(undefined)).toEqual({});
  });
});
