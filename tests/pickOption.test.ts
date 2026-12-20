// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isPlaceholderOption, normText, pickOption, pickOptionIndex } from '@/lib/engine/pickOption';

type ApiField = { name: string; values: { label: string }[] };
type ApiQuestion = { label: string; fields: ApiField[] };

/** fixture 旁边的 .questions.json 里某道题的选项文字（真实页面上的写法） */
function optionsOf(fixture: string, fieldName: string): string[] {
  const data = JSON.parse(readFileSync(`fixtures/greenhouse/${fixture}.questions.json`, 'utf8')) as {
    questions: ApiQuestion[];
    compliance?: { questions: ApiQuestion[] }[];
  };
  const all = [...data.questions, ...(data.compliance ?? []).flatMap((c) => c.questions)];
  const field = all.flatMap((q) => q.fields).find((f) => f.name === fieldName);
  if (!field) throw new Error(`no field ${fieldName} in ${fixture}`);
  return field.values.map((v) => v.label);
}

const pick = (options: string[], wanted: string[], mode?: 'loose' | 'strict') => {
  const i = pickOptionIndex(options, wanted, mode);
  return i === undefined ? undefined : options[i];
};

describe('normText', () => {
  it('lowercases, drops accents and punctuation', () => {
    expect(normText("Bachelor's Degree")).toBe('bachelor s degree');
    expect(normText('  Español / Inglés ')).toBe('espanol ingles');
    expect(normText('U.S. Citizen')).toBe('u s citizen');
  });
});

describe('pickOptionIndex', () => {
  const yesNo = ['Select...', 'Yes', 'No'];

  it('takes an exact match', () => {
    expect(pick(yesNo, ['No'])).toBe('No');
    expect(pick(yesNo, ['yes'])).toBe('Yes');
  });

  it('never picks the placeholder or an empty option', () => {
    expect(pick(['Select...', 'Yes', 'No'], ['select'])).toBeUndefined();
    expect(pick(['', 'Yes'], [''])).toBeUndefined();
    expect(pick(['Please select', 'A'], ['please select'])).toBeUndefined();
    // JazzHR 的默认项
    expect(pick(['-- No answer --', 'Yes', 'No'], ['no answer'])).toBeUndefined();
  });

  it('"No answer" is a placeholder only as the whole option text', () => {
    expect(isPlaceholderOption(normText('-- No answer --'))).toBe(true);
    expect(isPlaceholderOption(normText('No selection'))).toBe(true);
    expect(isPlaceholderOption(normText('No'))).toBe(false);
    expect(isPlaceholderOption(normText('No answer provided by the candidate'))).toBe(false);
    expect(pick(['-- No answer --', 'Yes', 'No'], ['No'])).toBe('No');
  });

  it('"no" does not match "not", "none" or "unknown"', () => {
    expect(pick(['None', 'Not sure', 'Unknown'], ['no'])).toBeUndefined();
  });

  it('matches whole words when there is no exact match', () => {
    expect(pick(["Bachelor's Degree", "Master's Degree", 'PhD'], ['Bachelor'])).toBe("Bachelor's Degree");
    expect(pick(['Yes, I am authorized', 'No, I am not authorized'], ['not authorized'])).toBe('No, I am not authorized');
  });

  it('gives up when several options match', () => {
    expect(pick(['Yes, now', 'Yes, in the future', 'No'], ['yes'])).toBeUndefined();
    expect(pick(['Other', 'Other'], ['Other'])).toBeUndefined();
  });

  it('tries wanted values in order', () => {
    expect(pick(['Decline To Self Identify', 'Female', 'Male'], ['Prefer not to say', 'Decline To Self Identify'])).toBe(
      'Decline To Self Identify',
    );
  });

  it('strict mode only takes exact matches', () => {
    expect(pick(["Bachelor's Degree", 'PhD'], ['Bachelor'], 'strict')).toBeUndefined();
    expect(pick(["Bachelor's Degree", 'PhD'], ["bachelor's degree"], 'strict')).toBe("Bachelor's Degree");
  });

  describe('real Greenhouse options', () => {
    it('gender: "Male" is exact and does not hit "Female"; "Man" matches nothing', () => {
      const gender = optionsOf('anthropic', 'gender');
      expect(pick(gender, ['Male'])).toBe('Male');
      expect(pick(gender, ['Man'])).toBeUndefined();
    });

    it('veteran status: "not a protected veteran" is unique, "protected veteran" is ambiguous', () => {
      const veteran = optionsOf('anthropic', 'veteran_status');
      expect(pick(veteran, ['I am not a protected veteran'])).toBe('I am not a protected veteran');
      expect(pick(veteran, ['not a protected veteran'])).toBe('I am not a protected veteran');
      expect(pick(veteran, ['protected veteran'])).toBeUndefined();
    });

    it('race: picks exact categories', () => {
      const race = optionsOf('anthropic', 'race');
      expect(pick(race, ['Asian'])).toBe('Asian');
      expect(pick(race, ['Two or More Races'])).toBe('Two or More Races');
    });

    it('Anduril export controls: "citizen" is unique, "yes" matches nothing', () => {
      const exportControls = optionsOf('anduril', 'question_12820299007');
      expect(pick(exportControls, ['A United States citizen or national'], 'strict')).toBe(
        'A United States citizen or national',
      );
      expect(pick(exportControls, ['citizen'])).toBe('A United States citizen or national');
      expect(pick(exportControls, ['Yes'])).toBeUndefined();
    });

    it('Anduril clearance eligibility: "No" is exact, "Yes" is ambiguous', () => {
      const clearance = optionsOf('anduril', 'question_12820297007');
      expect(pick(clearance, ['No'])).toBe('No');
      expect(pick(clearance, ['Yes'])).toBeUndefined(); // 两个选项都以 "Yes," 开头
    });

    it('Anduril past clearance: "no" does not hit "N/A - have never held..."', () => {
      const past = optionsOf('anduril', 'question_12820298007');
      expect(pick(past, ['No'])).toBeUndefined();
      expect(pick(past, ['N/A'])).toBe('N/A - have never held U.S. security clearance');
    });
  });
});

describe('pickOption', () => {
  it('returns the matching element', () => {
    const list = document.createElement('div');
    list.innerHTML = '<div role="option">Yes</div><div role="option">No</div>';
    const options = Array.from(list.querySelectorAll('[role=option]'));
    expect(pickOption(options, ['no'])?.textContent).toBe('No');
    expect(pickOption(options, ['maybe'])).toBeUndefined();
  });
});
