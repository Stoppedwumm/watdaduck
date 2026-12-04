// Pure timeline helpers shared by the player and its boundary tests.
export function slideAt(slides, time) {
  let index = 0;
  for (let i = 0; i < slides.length; i++) {
    if (time < slides[i].at) break;
    index = i;
  }
  return index;
}
export function captionAt(captions, time) {
  return captions.find((cue) => cue.start <= time && time < cue.end) || null;
}
