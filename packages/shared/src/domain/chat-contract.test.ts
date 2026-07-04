import { describe, expect, it } from 'vitest';
import {
  MAX_CHAT_COACH_FIELD_CHARS,
  MAX_CHAT_EDIT_CONTENT_CHARS,
  MAX_CHAT_EDITS,
  MAX_CHAT_REPLY_CHARS,
  parseChatTurn,
} from './chat-contract.js';

const WELL_FORMED = {
  reply: 'Done! I added a heading and a wobble animation.',
  coach: {
    worked: 'You said exactly which page to change.',
    evenBetterIf: 'Try naming the colour you want, like "make the heading coral".',
  },
  edits: [
    { path: 'index.html', content: '<!doctype html><h1>Dragons</h1>' },
    { path: 'style.css', content: 'h1 { color: coral; }' },
  ],
};

describe('chat-contract: well-formed responses', () => {
  it('round-trips reply, coach, and edits', () => {
    const turn = parseChatTurn(JSON.stringify(WELL_FORMED));
    expect(turn.reply).toBe(WELL_FORMED.reply);
    expect(turn.coach).toEqual(WELL_FORMED.coach);
    expect(turn.edits).toEqual(WELL_FORMED.edits);
  });

  it('trims whitespace on the reply and coach fields', () => {
    const turn = parseChatTurn(
      JSON.stringify({
        reply: '  Hello!  ',
        coach: { worked: ' Clear ask. ', evenBetterIf: ' Name the page. ' },
      }),
    );
    expect(turn.reply).toBe('Hello!');
    expect(turn.coach).toEqual({ worked: 'Clear ask.', evenBetterIf: 'Name the page.' });
  });

  it('normalises edit paths (validation happens later, at apply time)', () => {
    const turn = parseChatTurn(
      JSON.stringify({ reply: 'ok', edits: [{ path: '  Index.HTML ', content: '<p>hi</p>' }] }),
    );
    expect(turn.edits).toEqual([{ path: 'index.html', content: '<p>hi</p>' }]);
  });

  it('leaves an invalid-but-normalisable path for the apply-time gate to refuse', () => {
    const turn = parseChatTurn(
      JSON.stringify({ reply: 'ok', edits: [{ path: 'css/style.css', content: 'x' }] }),
    );
    expect(turn.edits).toEqual([{ path: 'css/style.css', content: 'x' }]);
  });
});

describe('chat-contract: fenced responses', () => {
  it('parses JSON wrapped in a markdown code fence', () => {
    const fenced = '```json\n' + JSON.stringify(WELL_FORMED) + '\n```';
    const turn = parseChatTurn(fenced);
    expect(turn.reply).toBe(WELL_FORMED.reply);
    expect(turn.edits).toHaveLength(2);
  });

  it('parses JSON with prose before the fence', () => {
    const chatty = 'Sure! Here is the update:\n\n```\n' + JSON.stringify(WELL_FORMED) + '\n```';
    const turn = parseChatTurn(chatty);
    expect(turn.reply).toBe(WELL_FORMED.reply);
    expect(turn.coach).toEqual(WELL_FORMED.coach);
  });
});

describe('chat-contract: partial responses', () => {
  it('accepts a reply-only turn (no coach, no edits)', () => {
    const turn = parseChatTurn(JSON.stringify({ reply: 'What colour should the dragon be?' }));
    expect(turn).toEqual({ reply: 'What colour should the dragon be?', coach: null, edits: [] });
  });

  it('accepts reply + edits with no coach', () => {
    const turn = parseChatTurn(
      JSON.stringify({ reply: 'Added!', edits: [{ path: 'game.js', content: 'let score = 0;' }] }),
    );
    expect(turn.coach).toBeNull();
    expect(turn.edits).toHaveLength(1);
  });

  it('drops a malformed coach whole but keeps the rest of the turn', () => {
    for (const coach of [
      { worked: 'Nice.' }, // missing evenBetterIf
      { worked: 'Nice.', evenBetterIf: 42 }, // wrong type
      { worked: '   ', evenBetterIf: 'Name the page.' }, // empty half
      'great prompt', // not an object
    ]) {
      const turn = parseChatTurn(
        JSON.stringify({ reply: 'ok', coach, edits: [{ path: 'a.html', content: 'x' }] }),
      );
      expect(turn.coach, `expected coach ${JSON.stringify(coach)} to be dropped`).toBeNull();
      expect(turn.reply).toBe('ok');
      expect(turn.edits).toHaveLength(1);
    }
  });

  it('drops malformed edit entries individually, keeping valid siblings', () => {
    const turn = parseChatTurn(
      JSON.stringify({
        reply: 'ok',
        edits: [
          { path: 'good.html', content: '<p>keep me</p>' },
          { path: 'no-content.html' },
          { content: 'no path' },
          { path: 7, content: 'numeric path' },
          'not an object',
          null,
          { path: '   ', content: 'blank path' },
          { path: 'also-good.css', content: 'p { margin: 0; }' },
        ],
      }),
    );
    expect(turn.edits).toEqual([
      { path: 'good.html', content: '<p>keep me</p>' },
      { path: 'also-good.css', content: 'p { margin: 0; }' },
    ]);
  });

  it('treats a non-array edits field as no edits', () => {
    const turn = parseChatTurn(
      JSON.stringify({ reply: 'ok', edits: { path: 'a.html', content: 'x' } }),
    );
    expect(turn.edits).toEqual([]);
  });

  it('keeps edits and coach when the reply field is malformed (reply becomes empty)', () => {
    const turn = parseChatTurn(
      JSON.stringify({ reply: 42, edits: [{ path: 'a.html', content: 'x' }] }),
    );
    expect(turn.reply).toBe('');
    expect(turn.edits).toHaveLength(1);
  });
});

describe('chat-contract: malformed responses fall back to a plain-text reply', () => {
  it('uses the raw text as the reply when there is no JSON at all', () => {
    const raw = "Sorry, I'm not sure what you mean — can you tell me more?";
    expect(parseChatTurn(raw)).toEqual({ reply: raw, coach: null, edits: [] });
  });

  it('falls back when braces are present but do not parse as JSON', () => {
    const raw = 'Try adding { color: red } to your css file!';
    expect(parseChatTurn(raw)).toEqual({ reply: raw, coach: null, edits: [] });
  });

  it('falls back when the JSON parses but contains nothing usable', () => {
    const raw = '{"totally": "unexpected", "shape": 1}';
    expect(parseChatTurn(raw)).toEqual({ reply: raw, coach: null, edits: [] });
  });

  it('falls back when the top-level JSON is an array wrapped in braces-less text', () => {
    const raw = 'Here you go: [1, 2, 3]';
    expect(parseChatTurn(raw)).toEqual({ reply: raw, coach: null, edits: [] });
  });

  it('handles the empty string', () => {
    expect(parseChatTurn('')).toEqual({ reply: '', coach: null, edits: [] });
  });

  it('trims the fallback reply', () => {
    expect(parseChatTurn('  hello there  ').reply).toBe('hello there');
  });
});

describe('chat-contract: oversized responses are guarded', () => {
  it('truncates a runaway reply to MAX_CHAT_REPLY_CHARS', () => {
    const turn = parseChatTurn(JSON.stringify({ reply: 'x'.repeat(MAX_CHAT_REPLY_CHARS + 500) }));
    expect(turn.reply).toHaveLength(MAX_CHAT_REPLY_CHARS);
  });

  it('truncates the fallback reply too', () => {
    const turn = parseChatTurn('y'.repeat(MAX_CHAT_REPLY_CHARS + 500));
    expect(turn.reply).toHaveLength(MAX_CHAT_REPLY_CHARS);
  });

  it('truncates each coach field to MAX_CHAT_COACH_FIELD_CHARS', () => {
    const turn = parseChatTurn(
      JSON.stringify({
        reply: 'ok',
        coach: {
          worked: 'w'.repeat(MAX_CHAT_COACH_FIELD_CHARS + 100),
          evenBetterIf: 'e'.repeat(MAX_CHAT_COACH_FIELD_CHARS + 100),
        },
      }),
    );
    expect(turn.coach?.worked).toHaveLength(MAX_CHAT_COACH_FIELD_CHARS);
    expect(turn.coach?.evenBetterIf).toHaveLength(MAX_CHAT_COACH_FIELD_CHARS);
  });

  it('keeps only the first MAX_CHAT_EDITS edits', () => {
    const edits = Array.from({ length: MAX_CHAT_EDITS + 5 }, (_, i) => ({
      path: `page${i}.html`,
      content: `<p>${i}</p>`,
    }));
    const turn = parseChatTurn(JSON.stringify({ reply: 'ok', edits }));
    expect(turn.edits).toHaveLength(MAX_CHAT_EDITS);
    expect(turn.edits[0]?.path).toBe('page0.html');
    expect(turn.edits[MAX_CHAT_EDITS - 1]?.path).toBe(`page${MAX_CHAT_EDITS - 1}.html`);
  });

  it('drops (never truncates) an edit whose content exceeds the text-file cap', () => {
    const turn = parseChatTurn(
      JSON.stringify({
        reply: 'ok',
        edits: [
          { path: 'huge.html', content: 'x'.repeat(MAX_CHAT_EDIT_CONTENT_CHARS + 1) },
          { path: 'fine.html', content: '<p>still here</p>' },
        ],
      }),
    );
    expect(turn.edits).toEqual([{ path: 'fine.html', content: '<p>still here</p>' }]);
  });
});
