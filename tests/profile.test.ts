import { describe, expect, it } from 'vitest';
import {
  exportProfileJson,
  fullName,
  parseProfile,
  parseProfileJson,
  profileTemplate,
  ProfileSchema,
  type Profile,
  type ProfileInput,
} from '@/utils/profile';

const minimal = (): ProfileInput => ({
  personal: {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '555-0100',
    location: { city: 'San Francisco', state: 'CA', country: 'United States' },
  },
  workAuth: { usCitizen: true, authorizedUS: true, needsSponsorshipNow: false, needsSponsorshipFuture: false },
});

function parseOk(input: unknown): Profile {
  const r = parseProfile(input);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.profile;
}

function errorsOf(input: unknown): string[] {
  const r = parseProfile(input);
  if (r.ok) throw new Error('expected validation to fail');
  return r.errors;
}

describe('ProfileSchema', () => {
  it('fills defaults for everything optional', () => {
    const p = parseOk(minimal());
    expect(p.links).toEqual({ linkedin: '', github: '', portfolio: '', other: [] });
    expect(p.education).toEqual([]);
    expect(p.experience).toEqual([]);
    expect(p.preferences).toEqual({ relocate: null, remote: 'any', startDate: '', salaryExpectation: '', howDidYouHear: [] });
    expect(p.eeo).toEqual({ gender: '', hispanicLatino: '', race: '', veteran: '', disability: '' });
    expect(p.answers).toEqual({});
    expect(p.personal.preferredName).toBe('');
    expect(p.workAuth.clearance).toBe('');
  });

  it('trims text', () => {
    const input = minimal();
    input.personal.firstName = '  Ada ';
    expect(parseOk(input).personal.firstName).toBe('Ada');
  });

  it('rejects an invalid email and reports its path', () => {
    const input = minimal();
    input.personal.email = 'not-an-email';
    expect(errorsOf(input).some((e) => e.startsWith('personal.email:'))).toBe(true);
  });

  it('requires workAuth: sensitive facts have no defaults', () => {
    const { workAuth: _omitted, ...rest } = minimal();
    expect(errorsOf(rest).some((e) => e.startsWith('workAuth'))).toBe(true);
  });

  describe('links', () => {
    it('accepts empty and http(s) URLs', () => {
      const input = minimal();
      input.links = { linkedin: '', github: 'https://github.com/ada' };
      expect(parseOk(input).links.github).toBe('https://github.com/ada');
    });

    it.each(['linkedin.com/in/ada', 'javascript:alert(1)', 'ftp://example.com'])('rejects %s', (url) => {
      const input = minimal();
      input.links = { linkedin: url };
      expect(errorsOf(input).some((e) => e.startsWith('links.linkedin:'))).toBe(true);
    });
  });

  describe('workAuth consistency', () => {
    it('rejects a U.S. citizen who needs sponsorship', () => {
      const input = minimal();
      input.workAuth = { ...input.workAuth, needsSponsorshipNow: true, needsSponsorshipFuture: true };
      expect(errorsOf(input).some((e) => e.startsWith('workAuth.needsSponsorshipNow:'))).toBe(true);
    });

    it('rejects a U.S. citizen marked as not authorized', () => {
      const input = minimal();
      input.workAuth = { ...input.workAuth, authorizedUS: false };
      expect(errorsOf(input).some((e) => e.startsWith('workAuth.authorizedUS:'))).toBe(true);
    });

    it('rejects needsSponsorshipNow without needsSponsorshipFuture', () => {
      const input = minimal();
      input.workAuth = { usCitizen: false, authorizedUS: true, needsSponsorshipNow: true, needsSponsorshipFuture: false };
      expect(errorsOf(input).some((e) => e.startsWith('workAuth.needsSponsorshipFuture:'))).toBe(true);
    });

    it('accepts a consistent non-citizen', () => {
      const input = minimal();
      input.workAuth = { usCitizen: false, authorizedUS: true, needsSponsorshipNow: false, needsSponsorshipFuture: true };
      expect(parseOk(input).workAuth.needsSponsorshipFuture).toBe(true);
    });
  });

  describe('education and experience', () => {
    const job = { company: 'Acme', title: 'Engineer', start: '2023-07' };

    it('accepts YYYY-MM and rejects other date formats', () => {
      const input = minimal();
      input.education = [{ school: 'MIT', degree: 'BS', major: 'CS', end: '2024-05' }];
      expect(parseOk(input).education[0]?.start).toBe('');

      input.education = [{ school: 'MIT', degree: 'BS', major: 'CS', end: '2024-13' }];
      expect(errorsOf(input).some((e) => e.startsWith('education.0.end:'))).toBe(true);

      input.education = [{ school: 'MIT', degree: 'BS', major: 'CS', end: '05/2024' }];
      expect(errorsOf(input).some((e) => e.startsWith('education.0.end:'))).toBe(true);
    });

    it('accepts a current job without an end month', () => {
      const input = minimal();
      input.experience = [{ ...job, current: true }];
      expect(parseOk(input).experience[0]?.bullets).toEqual([]);
    });

    it('accepts a past job with an end month', () => {
      const input = minimal();
      input.experience = [{ ...job, end: '2024-06' }];
      expect(parseOk(input).experience[0]?.current).toBe(false);
    });

    it('rejects a past job without an end month', () => {
      const input = minimal();
      input.experience = [{ ...job }];
      expect(errorsOf(input).some((e) => e.startsWith('experience.0.end:'))).toBe(true);
    });

    it('rejects a current job that also has an end month', () => {
      const input = minimal();
      input.experience = [{ ...job, end: '2024-06', current: true }];
      expect(errorsOf(input).some((e) => e.startsWith('experience.0.end:'))).toBe(true);
    });
  });
});

describe('JSON import / export', () => {
  it('round-trips through export and import', () => {
    const p = parseOk(minimal());
    const back = parseProfileJson(exportProfileJson(p));
    expect(back).toEqual({ ok: true, profile: p });
  });

  it('reports malformed JSON instead of throwing', () => {
    const r = parseProfileJson('{ not json');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors[0]).toMatch(/^Invalid JSON/);
  });
});

describe('profileTemplate', () => {
  it('lists every top-level section of the schema', () => {
    expect(Object.keys(profileTemplate()).sort()).toEqual(Object.keys(ProfileSchema.shape).sort());
  });

  it('cannot be saved unchanged: required fields and workAuth must be filled in', () => {
    const errors = errorsOf(profileTemplate());
    expect(errors.some((e) => e.startsWith('personal.firstName:'))).toBe(true);
    expect(errors.some((e) => e.startsWith('personal.email:'))).toBe(true);
    for (const key of ['usCitizen', 'authorizedUS', 'needsSponsorshipNow', 'needsSponsorshipFuture']) {
      expect(errors.some((e) => e.startsWith(`workAuth.${key}:`))).toBe(true);
    }
  });

  it('becomes valid once filled in', () => {
    const filled = {
      ...profileTemplate(),
      personal: minimal().personal,
      workAuth: minimal().workAuth,
      education: [{ school: 'MIT', degree: 'BS', major: 'CS', start: '', end: '2024-05', gpa: '' }],
      experience: [],
    };
    expect(parseOk(filled).preferences.relocate).toBeNull();
  });
});

it('fullName joins first and last name', () => {
  expect(fullName(parseOk(minimal()))).toBe('Ada Lovelace');
});
