const segmenter = new Intl.Segmenter(undefined, {
  granularity: 'grapheme',
});

export function segmentGraphemes(text: string) {
  return segmenter.segment(text);
}

export function getGraphemeLength(text: string) {
  let length = 0;
  for (const _ of segmenter.segment(text)) {
    length += 1;
  }
  return length;
}
