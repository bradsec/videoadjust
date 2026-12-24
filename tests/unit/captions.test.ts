import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CAPTIONS,
  captionAt,
  captionOverlays,
  hasCaptions,
  normalizeCaptions,
  parseSubtitles,
  serializeSrt,
} from '../../src/core/captions';

describe('parseSubtitles', () => {
  it('reads SRT cues with comma milliseconds, CRLF and multi-line text', () => {
    const srt =
      '1\r\n00:00:01,000 --> 00:00:02,500\r\nHello\r\nthere\r\n\r\n2\r\n00:01:02,250 --> 00:01:03,000\r\n<i>Second</i>\r\n';
    expect(parseSubtitles(srt)).toEqual([
      { start: 1, end: 2.5, text: 'Hello\nthere' },
      { start: 62.25, end: 63, text: 'Second' },
    ]);
  });

  it('reads WebVTT with a header, cue ids, settings and short timestamps', () => {
    const vtt =
      'WEBVTT\n\nNOTE skipped\n\nintro\n00:01.000 --> 00:02.000 align:start line:90%\nOne\n\n00:00:03.000 --> 00:00:04.000\n<v Speaker>Two</v>\n';
    expect(parseSubtitles(vtt)).toEqual([
      { start: 1, end: 2, text: 'One' },
      { start: 3, end: 4, text: 'Two' },
    ]);
  });

  it('skips malformed blocks and cues that end before they start', () => {
    expect(
      parseSubtitles(
        'garbage\n\n00:00:05,000 --> 00:00:04,000\nBackwards\n\n00:00:06,000 --> x\nBad',
      ),
    ).toEqual([]);
  });

  it('splits cues whose separator line holds only spaces', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\nOne\n \n2\n00:00:03,000 --> 00:00:04,000\nTwo\n';
    expect(parseSubtitles(srt).map((cue) => cue.text)).toEqual(['One', 'Two']);
  });

  it('keeps caption text after a blank line or a line of spaces', () => {
    for (const gap of ['', ' ', '\u00a0', ' \n\n\t']) {
      const srt = `1\n00:00:01,000 --> 00:00:02,000\nTop\n${gap}\nBottom\n\n2\n00:00:03,000 --> 00:00:04,000\nX\n`;
      expect(parseSubtitles(srt).map((cue) => cue.text)).toEqual([`Top\n${gap}\nBottom`, 'X']);
    }
    const vtt =
      'WEBVTT\n\n00:01.000 --> 00:02.000\nTop\n \nBottom\n\nNOTE no\n\n00:03.000 --> 00:04.000\nX';
    expect(parseSubtitles(vtt).map((cue) => cue.text)).toEqual(['Top\n \nBottom', 'X']);
  });

  it('reports text it leaves out', () => {
    const skipped = (text: string) => {
      let count = 0;
      parseSubtitles(text, () => count++);
      return count;
    };
    const cue = '1\n00:00:01,000 --> 00:00:02,000\nOne\n\n';
    expect(skipped(cue)).toBe(0);
    expect(skipped(`${cue}2\n00:00:06,000 --> x\nBad`)).toBe(1);
    expect(skipped(`${cue}00:00:05,000 --> 00:00:04,000\nBackwards`)).toBe(1);
    expect(skipped(`${cue}Not a number\n00:00:03,000 --> 00:00:04,000\nTwo`)).toBe(1);
    expect(skipped('WEBVTT\n\n00:01.000 --> 00:02.000\n\nLost text\n')).toBe(1);
    expect(skipped(`WEBVTT\n\nSTYLE\n::cue {}\n\n${cue}NOTE hidden\n\nLost text\n`)).toBe(1);
  });

  it('reads a file of blank lines quickly', () => {
    const start = performance.now();
    expect(parseSubtitles('\n \n'.repeat(500_000))).toEqual([]);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('removes SRT position codes but keeps other braces', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\n{\\an8}{\\pos(10,20)}Top {line}\n';
    expect(parseSubtitles(srt)[0]!.text).toBe('Top {line}');
  });

  it('strips a byte order mark', () => {
    expect(parseSubtitles('\uFEFF1\n00:00:00,000 --> 00:00:01,000\nA')).toEqual([
      { start: 0, end: 1, text: 'A' },
    ]);
  });
});

describe('normalizeCaptions', () => {
  it('sorts cues, drops empty or invalid ones and clamps text length', () => {
    const value = normalizeCaptions({
      cues: [
        { start: 4, end: 5, text: 'B' },
        { start: 1, end: 2, text: 'A' },
        { start: 3, end: 3, text: 'zero length' },
        { start: 6, end: 7, text: '   ' },
        { start: Number.NaN, end: 1, text: 'nan' },
        { start: 8, end: 9, text: 'x'.repeat(600) },
      ],
      size: 'huge',
      position: 'top',
      background: 'box',
    });
    expect(value.cues.map((cue) => cue.text.slice(0, 1))).toEqual(['A', 'B', 'x']);
    expect(value.cues[2]!.text).toHaveLength(500);
    expect(value).toMatchObject({ size: 'medium', position: 'top', background: 'box' });
  });

  it('does not cut a character in half at the length limit', () => {
    const text = 'x'.repeat(499) + '\u{1f600}';
    expect(normalizeCaptions({ cues: [{ start: 0, end: 1, text }] }).cues[0]!.text).toBe(
      'x'.repeat(499),
    );
  });

  it('returns defaults for missing input and limits the cue count', () => {
    expect(normalizeCaptions(undefined)).toEqual(DEFAULT_CAPTIONS);
    const cues = Array.from({ length: 2100 }, (_, i) => ({ start: i, end: i + 0.5, text: 'c' }));
    expect(normalizeCaptions({ cues }).cues).toHaveLength(2000);
  });
});

describe('captionAt and overlays', () => {
  const captions = normalizeCaptions({
    cues: [
      { start: 1, end: 2, text: 'A' },
      { start: 2, end: 3, text: 'B' },
    ],
  });

  it('finds the cue showing at a source time, end exclusive', () => {
    expect(captionAt(captions, 0.5)).toBe(-1);
    expect(captionAt(captions, 1)).toBe(0);
    expect(captionAt(captions, 2)).toBe(1);
    expect(captionAt(captions, 3)).toBe(-1);
    expect(hasCaptions(captions)).toBe(true);
    expect(hasCaptions(DEFAULT_CAPTIONS)).toBe(false);
  });

  it('builds a text overlay sized to the short edge at the chosen position', () => {
    const landscape = captionOverlays(captions, 'Hi', 1920, 1080);
    const portrait = captionOverlays(
      { ...captions, position: 'top', background: 'box' },
      'Hi',
      1080,
      1920,
    );
    expect(landscape.text).toMatchObject({
      enabled: true,
      content: 'Hi',
      anchor: 'bottom-center',
      legibility: 'outline',
    });
    expect(landscape.image.enabled).toBe(false);
    expect(portrait.text).toMatchObject({ anchor: 'top-center', legibility: 'box' });
    expect(portrait.text.fontSize * 1920).toBeCloseTo(landscape.text.fontSize * 1080, 6);
  });
});

describe('subtitle character references', () => {
  it('decodes WebVTT escapes in cue text', () => {
    const vtt = 'WEBVTT\n\n00:00.000 --> 00:01.000\nTom &amp; Jerry &lt;3\n';
    expect(parseSubtitles(vtt)[0]!.text).toBe('Tom & Jerry <3');
  });
});

describe('serializeSrt', () => {
  const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

  it('writes numbered CRLF blocks and carries rounded milliseconds into the hour', () => {
    const bytes = serializeSrt([
      { start: 1.543, end: 2, text: 'One\nTwo' },
      { start: 3599.9996, end: 3601.25, text: 'Hour' },
    ]);
    expect(decode(bytes)).toBe(
      '1\r\n00:00:01,543 --> 00:00:02,000\r\nOne\r\nTwo\r\n\r\n' +
        '2\r\n01:00:00,000 --> 01:00:01,250\r\nHour\r\n',
    );
  });

  it('reads back Unicode, markup characters, position codes and overlapping cues', () => {
    const cues = [
      { start: 0, end: 4, text: 'Caf\u00e9 \u5b57\u5e55 \u{1f600}' },
      { start: 1, end: 3, text: 'if a < b && c > d --> <i>x</i>' },
      { start: 1, end: 2, text: '&amp; {\\an8} {x}\n \n2\nend' },
    ];
    expect(parseSubtitles(decode(serializeSrt(cues)))).toEqual(cues);
  });

  it('refuses text and times that SRT cannot hold', () => {
    const cue = { start: 1, end: 2, text: 'ok' };
    for (const text of ['a\n\nb', 'end\n', ' start', 'half \ud83d'])
      expect(() => serializeSrt([cue, { ...cue, text }])).toThrow(/^Caption 2 .*blank lines/);
    expect(() => serializeSrt([{ start: 1, end: 1.0002, text: 'short' }])).toThrow(
      /^Caption 1 .*millisecond/,
    );
  });

  it('refuses a file over the import limit instead of shortening it', () => {
    const cues = Array.from({ length: 2000 }, (_, i) => ({
      start: i,
      end: i + 1,
      text: '&'.repeat(500),
    }));
    expect(() => serializeSrt(cues)).toThrow(/2 MB/);
  });
});

describe('mistyped SRT times', () => {
  const first = '1\n00:00:00,000 --> 00:00:01,000\nFirst\n\n';
  it.each(['->', '- ->', '\u2192', '\u2014>'])('leaves out a cue whose times use %s', (arrow) => {
    let skipped = 0;
    const cues = parseSubtitles(
      `${first}2\n00:00:01,000 ${arrow} 00:00:02,000\nSecond\n\n3\n00:00:02,000 --> 00:00:03,000\nThird`,
      () => skipped++,
    );
    expect(cues.map((cue) => cue.text)).toEqual(['First', 'Third']);
    expect(skipped).toBe(1);
  });
  it('keeps a number or a time that is part of the text', () => {
    const [cue] = parseSubtitles(`${first}42\nis the answer at 00:00:01,000`);
    expect(cue!.text).toBe('First\n\n42\nis the answer at 00:00:01,000');
  });
  it('leaves out mistyped times with no blank line, number or end time', () => {
    const read = (text: string) => {
      let skipped = 0;
      return [parseSubtitles(text, () => skipped++).map((cue) => cue.text), skipped];
    };
    expect(read(`${first}2\n\n00:00:01,000 -> 00:00:02,000\nSecond`)).toEqual([['First'], 1]);
    expect(read(`${first}00:00:01,000 -> 00:00:02,000\nSecond`)).toEqual([['First'], 1]);
    expect(read(`${first}2\n00:00:01,000\nSecond`)).toEqual([['First'], 1]);
    expect(read(`${first}2\n00:00:01,000 Second`)).toEqual([['First'], 1]);
    expect(read(`${first.trim()}\n2\n00:00:01,000 -> 00:00:02,000\nSecond`)).toEqual([
      ['First'],
      1,
    ]);
    expect(read(`Lost\n\n${first}`)).toEqual([['First'], 1]);
    expect(read('1\n00:00:00,000 --> 00:00:01,000 Lost\nFirst')).toEqual([['First'], 1]);
  });
});

describe('SRT cue numbers', () => {
  const texts = (srt: string) => parseSubtitles(srt).map((cue) => cue.text);
  const one = '1\n00:00:00,000 --> 00:00:01,000\nHello\n';
  const two = '2\n00:00:01,000 --> 00:00:02,000\nWorld\n';
  it('keeps numbers out of the text when blank lines are missing or extra', () => {
    expect(texts(`${one}\n2\n\n00:00:01,000 --> 00:00:02,000\nWorld`)).toEqual(['Hello', 'World']);
    // Attached to the text above it, the number may be dialogue, so it is kept.
    expect(texts(`${one}2\n\n00:00:01,000 --> 00:00:02,000\nWorld`)).toEqual(['Hello\n2', 'World']);
    expect(texts(`${one}\n2\n`)).toEqual(['Hello']);
    expect(texts(`${one}${two}`)).toEqual(['Hello', 'World']);
    expect(texts(`${one}\n${two}`.replaceAll('\n', '\r\r\n'))).toEqual(['Hello', 'World']);
    expect(texts(`${one}\n${two}`.replaceAll('\n', '\n\n'))).toEqual(['Hello', 'World']);
  });
  it('counts a missing number and says when a stray number was the only text', () => {
    expect(texts(`${one}\n00:00:01,000 --> 00:00:02,000\nWorld\n\n3\n`)).toEqual([
      'Hello',
      'World',
    ]);
    let skipped = 0;
    const cues = parseSubtitles('1\n00:00:00,000 --> 00:00:01,000\n\n2\n', () => skipped++);
    expect([cues, skipped]).toEqual([[], 1]);
  });
  it('reads a large file of unclosed position codes without freezing', () => {
    const started = performance.now();
    parseSubtitles(one + '{\\'.repeat(200_000));
    expect(performance.now() - started).toBeLessThan(1000);
  });
  it('keeps other numbers and unescaped comparisons as text', () => {
    expect(texts(`${one}\n42\n`)).toEqual(['Hello\n\n42']);
    expect(texts(`${one}2\n`)).toEqual(['Hello\n2']);
    expect(texts(`${one}if a < b and c > d <i>x</i>\n`)).toEqual(['Hello\nif a < b and c > d x']);
  });
});

describe('SRT text that resembles times or cue numbers', () => {
  const one = '1\n00:00:00,000 --> 00:00:01,000\n';
  const times = '00:00:01,000 --> 00:00:02,000\nNext';
  it.each([
    ['01:23.45 vs 01:24.55', `\n\n2\n${times}`],
    ['01:23.45 - 01:24.55', `\n\n2\n${times}`],
    ['1\n12:30:00 PM', `\n\n2\n${times}`],
    ['2', `\n\n${times}`],
    ['Score\n2', `\n\n${times}`],
  ])('keeps %j', (text, rest) => {
    let skipped = 0;
    const cues = parseSubtitles(one + text + rest, () => skipped++);
    expect(cues.map((cue) => cue.text)).toEqual([text, 'Next']);
    expect(skipped).toBe(0);
  });
});
