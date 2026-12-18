import { describe, expect, it } from "vitest";
import { nextTrail } from "@/lib/nav/trail";

describe("back link trail", () => {
  it("adds pages, and ignores a reload or a tab change on the same page", () => {
    expect(nextTrail([], "/a", false)).toEqual(["/a"]);
    expect(nextTrail(["/a"], "/b", false)).toEqual(["/a", "/b"]);
    expect(nextTrail(["/a", "/b"], "/b", false)).toEqual(["/a", "/b"]);
  });
  it("going back takes the last page off, so the first page knows it has nowhere to go back to", () => {
    expect(nextTrail(["/a", "/b"], "/a", true)).toEqual(["/a"]);
  });
  it("opening the earlier page by a link is a new step", () => {
    expect(nextTrail(["/a", "/b"], "/a", false)).toEqual(["/a", "/b", "/a"]);
  });
  it("browser Forward adds the page again", () => {
    expect(nextTrail(["/a"], "/b", true)).toEqual(["/a", "/b"]);
  });
});
