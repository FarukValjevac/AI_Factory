import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { attachFile, saveImages } from "./media.js";

describe("attachFile", () => {
  const bytes = Buffer.from([1, 2, 3]);

  it("turns an image into a data URL and audio into input_audio by extension", () => {
    expect(attachFile("shot.PNG", bytes)).toEqual({
      type: "image_url",
      image_url: { url: "data:image/png;base64,AQID" },
    });
    expect(attachFile("voice.oga", bytes)).toEqual({
      type: "input_audio",
      input_audio: { data: "AQID", format: "ogg" },
    });
  });

  it("refuses other files", () => {
    expect(() => attachFile("notes.txt", bytes)).toThrow(/unsupported file type/);
  });
});

describe("saveImages", () => {
  it("writes each image and the prompt next to them", () => {
    const dir = mkdtempSync(join(tmpdir(), "media-"));
    const url = "data:image/png;base64,AQID";
    const files = saveImages([url, url], join(dir, "icons", "app.png"), "a round app icon");
    expect(files).toEqual([join(dir, "icons", "app.png"), join(dir, "icons", "app-2.png")]);
    expect(readdirSync(join(dir, "icons")).sort()).toEqual(["app-2.png", "app.png", "app.prompt.txt"]);
    expect([...readFileSync(files[0]!)]).toEqual([1, 2, 3]);
    expect(readFileSync(join(dir, "icons", "app.prompt.txt"), "utf8")).toBe("a round app icon");
  });

  it("names the file after the image's type", () => {
    const dir = mkdtempSync(join(tmpdir(), "media-"));
    const jpeg = "data:image/jpeg;base64,AQID";
    expect(saveImages([jpeg], join(dir, "a.png"), "p")).toEqual([join(dir, "a.jpg")]);
    expect(saveImages([jpeg], join(dir, "b.jpeg"), "p")).toEqual([join(dir, "b.jpeg")]);
  });

  it("refuses an image that is not a data URL", () => {
    const dir = mkdtempSync(join(tmpdir(), "media-"));
    expect(() => saveImages(["https://x/y.png"], join(dir, "a.png"), "p")).toThrow(/not a data URL/);
  });
});
