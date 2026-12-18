import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64 } from '@/utils/base64';

describe('base64', () => {
  it('round-trips every byte value', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });

  it('matches the standard encoding', () => {
    expect(bytesToBase64(new TextEncoder().encode('%PDF-1.4\n'))).toBe('JVBERi0xLjQK');
  });

  it('handles a multi-megabyte file without overflowing the stack', () => {
    const bytes = Uint8Array.from({ length: 3 * 1024 * 1024 }, (_, i) => (i * 31) % 256);
    const back = base64ToBytes(bytesToBase64(bytes));
    expect(back.length).toBe(bytes.length);
    expect(back).toEqual(bytes);
  });
});
