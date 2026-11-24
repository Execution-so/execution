import { describe, it, expect } from 'vitest';
import { tokens } from './design-tokens';

describe('dashboard tokens', () => {
  it('exposes status tonal backgrounds', () => {
    expect(tokens.status.tonalBg.red).toBeDefined();
    expect(tokens.status.tonalBg.amber).toBeDefined();
    expect(tokens.status.tonalBg.green).toBeDefined();
    expect(tokens.status.tonalBg.violet).toBeDefined();
  });

  it('exposes status tonal borders + foregrounds', () => {
    expect(tokens.status.tonalBorder.red).toBeDefined();
    expect(tokens.status.tonalFg.green).toBeDefined();
  });

  it('exposes pace gradients', () => {
    expect(tokens.gradient.paceFab).toMatch(/linear-gradient/);
    expect(tokens.gradient.paceCta).toMatch(/linear-gradient/);
  });

  it('exposes mono tag palette (5 tones)', () => {
    expect(tokens.monoTag.violet.bg).toBeDefined();
    expect(tokens.monoTag.violet.fg).toBeDefined();
    expect(tokens.monoTag.amber.bg).toBeDefined();
    expect(tokens.monoTag.red.bg).toBeDefined();
    expect(tokens.monoTag.green.bg).toBeDefined();
    expect(tokens.monoTag.neutral.bg).toBeDefined();
  });

  it('exposes drift-card / pace-card / warn-card surface backgrounds', () => {
    expect(tokens.bg.driftCard).toBeDefined();
    expect(tokens.bg.paceCard).toBeDefined();
    expect(tokens.bg.warnCard).toBeDefined();
  });
});
