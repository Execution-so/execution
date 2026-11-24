import { describe, it, expect } from 'vitest';
import { VOICE_CONTRACT, BANNED_PHRASES, hasBannedPhrase } from './voice-contract';
import { BRAND } from '@shared/brand';

describe('voice-contract', () => {
  it('exports VOICE_CONTRACT — counsel-voice persona string', () => {
    expect(typeof VOICE_CONTRACT).toBe('string');
    expect(VOICE_CONTRACT).toMatch(/Pace/);
    expect(VOICE_CONTRACT).toMatch(/strategy consultant|counsel/i);
    expect(VOICE_CONTRACT.length).toBeGreaterThan(100); // not stub
  });

  it('VOICE_CONTRACT is byte-identical to Ch.5 plan-detail-narrative pre-extraction literal', () => {
    // Hardcoded snapshot of what Ch.5 prompt.ts shipped with in PR #80.
    // If this breaks, voice has drifted and both Ch.4 and Ch.5 prompts
    // need to be reviewed together.
    const PR80_LITERAL = `You are Pace, the strategic co-pilot inside ${BRAND.name}. Your voice is the elite strategy consultant with startup speed: professional, insightful, concise, proactive. Never use generic encouragement, never use filler, never ask the user a question back. Cite every claim.`;
    expect(VOICE_CONTRACT).toBe(PR80_LITERAL);
  });

  it('BANNED_PHRASES is byte-identical to Ch.5 literal', () => {
    const PR80_PHRASES = [
      'Great progress!',
      "You're doing great",
      'amazing work',
      'exciting',
      "let's",
      'we should consider',
      'It seems like',
      'I think',
      'It looks like everything is',
    ];
    expect(BANNED_PHRASES).toEqual(PR80_PHRASES);
  });

  describe('hasBannedPhrase', () => {
    it('flags "Great progress!" anywhere in body', () => {
      expect(hasBannedPhrase('Great progress! KR moved 12%.')).toBe(true);
    });
    it('flags case-insensitive matches', () => {
      // Note: banned phrase is "Great progress!" — must include the punctuation.
      // Test input keeps the "!" to verify case-insensitive substring matching.
      expect(hasBannedPhrase('GREAT PROGRESS! — keep going')).toBe(true);
    });
    it('flags substring matches', () => {
      expect(hasBannedPhrase("It looks like everything is on track.")).toBe(true);
    });
    it('passes counsel-voice body', () => {
      expect(hasBannedPhrase("Activation rate hasn't moved in 28 days [1] — reach out to the owner.")).toBe(false);
    });
  });
});
