// 测试用的假 profile（不是真人数据）
import { parseProfile, type Profile, type ProfileInput } from '@/utils/profile';

export function testProfile(changes: (p: ProfileInput) => void = () => {}): Profile {
  const input: ProfileInput = {
    personal: {
      firstName: 'Ada',
      lastName: 'Lovelace',
      preferredName: '',
      email: 'ada@example.com',
      phone: '+1 415 555 0100',
      location: { city: 'San Francisco', state: 'CA', country: 'United States', zip: '94110' },
    },
    links: { linkedin: 'https://www.linkedin.com/in/ada', github: 'https://github.com/ada', portfolio: 'https://ada.dev' },
    education: [
      { school: 'University of California, Berkeley', degree: 'Bachelor of Science', major: 'Computer Science', end: '2026-05', gpa: '3.8' },
    ],
    experience: [
      { company: 'Analytical Engines', title: 'Software Engineer Intern', start: '2025-06', end: '2025-09', current: false },
    ],
    workAuth: { usCitizen: true, authorizedUS: true, needsSponsorshipNow: false, needsSponsorshipFuture: false },
    preferences: { relocate: true, startDate: 'June 2026' },
    eeo: {
      gender: 'Female',
      hispanicLatino: 'No',
      race: 'Asian',
      veteran: 'I am not a protected veteran',
      disability: 'No, I do not have a disability',
    },
    answers: { how_did_you_hear: 'LinkedIn' },
  };
  changes(input);
  const result = parseProfile(input);
  if (!result.ok) throw new Error(`invalid test profile: ${result.errors.join('; ')}`);
  return result.profile;
}
