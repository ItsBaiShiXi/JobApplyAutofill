import { describe, expect, it } from 'vitest';
import { pickBoolean } from '@/lib/mapping/pickBoolean';

const pick = (options: string[], value: boolean) => {
  const i = pickBoolean(options, value);
  return i === undefined ? undefined : options[i];
};

describe('pickBoolean', () => {
  it('plain Yes / No, skipping the placeholder', () => {
    const options = ['Select...', 'Yes', 'No'];
    expect(pick(options, true)).toBe('Yes');
    expect(pick(options, false)).toBe('No');
  });

  it('options that start with Yes / No', () => {
    const options = ['Yes, I am authorized to work in the U.S.', 'No, I am not authorized'];
    expect(pick(options, true)).toBe(options[0]);
    expect(pick(options, false)).toBe(options[1]);
  });

  it('a "prefer not to say" option next to Yes / No is never picked', () => {
    const options = ['Yes', 'No', 'I prefer not to say'];
    expect(pick(options, true)).toBe('Yes');
    expect(pick(options, false)).toBe('No');
  });

  it('"None of the above" is not a "No"', () => {
    expect(pick(['Yes', 'None of the above'], false)).toBeUndefined();
  });

  it('gives up when two options start with Yes (Anduril clearance question)', () => {
    const options = ['Yes, I hold an active U.S. security clearance', 'Yes, I am eligible for a U.S. security clearance', 'No'];
    expect(pick(options, true)).toBeUndefined();
    expect(pick(options, false)).toBe('No');
  });

  it('True / False', () => {
    expect(pick(['True', 'False'], false)).toBe('False');
  });

  it('two statements, one negated', () => {
    const options = ['I will require sponsorship', 'I will not require sponsorship'];
    expect(pick(options, true)).toBe(options[0]);
    expect(pick(options, false)).toBe(options[1]);
    expect(pick(["I don't need sponsorship", 'I need sponsorship'], false)).toBe("I don't need sponsorship");
  });

  it('a decline option is set aside before reading negations', () => {
    const options = ['I am authorized', 'I am not authorized', 'Prefer not to answer'];
    expect(pick(options, false)).toBe('I am not authorized');
    // 去掉 "Prefer not to say" 只剩一个选项：不能把 "Prefer not to say" 当成否定答案
    expect(pick(['I am a protected veteran', 'Prefer not to say'], false)).toBeUndefined();
    expect(pick(['I am a protected veteran', 'I decline to self-identify'], false)).toBeUndefined();
  });

  it('does not infer from negations with three or more answers', () => {
    expect(pick(['U.S. Citizen', 'Permanent Resident', 'Not authorized to work'], false)).toBeUndefined();
    expect(pick(['U.S. Citizen', 'Permanent Resident', 'Not authorized to work'], true)).toBeUndefined();
  });

  it('gives up when it cannot tell', () => {
    expect(pick([], true)).toBeUndefined();
    expect(pick(['Select...'], true)).toBeUndefined();
    expect(pick(['Male', 'Female'], true)).toBeUndefined();
    expect(pick(['I am not sure', 'I do not know'], true)).toBeUndefined();
    // 只有一个选项的确认题："Yes" 对 false 不选
    expect(pick(['Yes'], false)).toBeUndefined();
  });
});
