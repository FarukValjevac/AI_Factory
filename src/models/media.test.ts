import { describe, expect, it } from "vitest";
import { attachFile } from "./media.js";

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
