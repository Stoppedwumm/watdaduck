import test from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { slideAt, captionAt, sharedTime } from "../public/tutorial-timing.js";
const root = new URL("../public/", import.meta.url);
const data = JSON.parse(
  await readFile(new URL("tutorial-data.json", root), "utf8"),
);
test("tutorial covers the complete narration with bilingual slides and original speaker captions", () => {
  assert.equal(data.slides[0].at, 0);
  assert.equal(data.slides.length, 8);
  for (const [i, slide] of data.slides.entries()) {
    assert(slide.at < data.duration);
    if (i) assert(slide.at > data.slides[i - 1].at);
    for (const lang of ["en", "de"])
      for (const field of ["title", "body", "note", "kicker"])
        assert(slide[field][lang].length > 0);
  }
  assert.match(
    data.slides.find((s) => s.id === "crown").note.en,
    /cannot submit/,
  );
  assert.match(
    data.slides.find((s) => s.id === "crown").note.de,
    /kein Meme abgeben/,
  );
  assert.equal(data.captions.length, 37);
  assert.deepEqual([...new Set(data.captions.map((c) => c.speaker))].sort(), [
    "?",
    "Christian",
  ]);
  for (const cue of data.captions) {
    assert(cue.start >= 0 && cue.end > cue.start && cue.end <= data.duration);
  }
});
test("slide and caption boundaries follow audio seeking, including silent gaps", () => {
  assert.equal(slideAt(data.slides, 0), 0);
  const prompt = data.slides.findIndex((s) => s.id === "prompt");
  assert.equal(slideAt(data.slides, 60.139), prompt - 1);
  assert.equal(slideAt(data.slides, 60.14), prompt);
  assert.equal(slideAt(data.slides, 89.94), 7);
  assert.equal(captionAt(data.captions, 7.56), null);
  assert.equal(captionAt(data.captions, 7.92).speaker, "Christian");
  assert.equal(
    captionAt(data.captions, 56.5).text,
    "Jetzt halt deine [Piepton]!",
  );
  assert.equal(captionAt(data.captions, 89.939592), null);
});
test("bundled narration, transcript and timeline agree", async () => {
  assert((await stat(new URL(data.audio.slice(1), root))).size > 0);
  const srt = await readFile(new URL(data.transcript.slice(1), root), "utf8");
  for (const cue of data.captions)
    assert(srt.includes(`${cue.speaker}: ${cue.text}`));
  const probe = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "json",
      new URL(data.audio.slice(1), root).pathname,
    ],
    { encoding: "utf8" },
  );
  if (probe.status === 0)
    assert(
      Math.abs(JSON.parse(probe.stdout).format.duration - data.duration) < 0.05,
    );
});

test("shared tutorial timeline handles clock skew, pauses and duration bounds", () => {
  const playback = {
    position: 10,
    startedAt: 100000,
    clockOffset: 4000,
    paused: false,
    duration: 90,
  };
  assert.equal(sharedTime(playback, 99000), 13);
  assert.equal(sharedTime({ ...playback, paused: true }, 999999), 10);
  assert.equal(sharedTime(playback, 999999), 90);
  assert.equal(sharedTime({ ...playback, position: 0 }, 0), 0);
});
