// 同意类题再分三种（lib/mapping/consent.ts）：仲裁、真正的选择、要我确认的；以及选项里哪一项是“同意”。
// 题目来自 fixtures 里的真实页面（Anthropic、OpenAI、Discord、Palantir、Breezy）。
import { describe, expect, it } from 'vitest';
import { normText } from '@/lib/engine/pickOption';
import { agreeOptionIndex, consentKind } from '@/lib/mapping/consent';
import { normLabel } from '@/lib/mapping/rules';

const kind = (label: string, description = '') => consentKind(normLabel(label), normText(description));

describe('consentKind', () => {
  it.each([
    ['AI Policy for Application', 'We invite you to review our AI partnership guidelines and confirm your understanding by selecting "Yes."'],
    ['By checking this box, I consent to Discord collecting, storing, and processing my responses to the demographic data survey', ''],
    ['I hereby certify that I have not knowingly withheld any information that might adversely affect my chances for employment', ''],
    ['I have read and agree to the privacy policy', ''],
    ['I acknowledge the Terms and Conditions', ''],
    ['Check this box to confirm the statement above.', 'I understand that the information I provide will be used in accordance with the Privacy Policy.'],
  ])('acknowledge: %s', (label, description) => {
    expect(kind(label, description)).toBe('acknowledge');
  });

  it.each([
    ['Please read the arbitration agreement below', 'Agreement to Arbitrate I understand and agree that both Anthropic and I waive …'],
    ['Agreement to Arbitrate', ''],
    ['Applicant Arbitration Agreement Acknowledgement', 'Applicant Arbitration Agreement'],
    // 题目像确认类，说明里是仲裁
    ['I acknowledge and agree to the terms above', 'Any dispute will be resolved by final and binding arbitration.'],
  ])('arbitration: %s', (label, description) => {
    expect(kind(label, description)).toBe('arbitration');
  });

  it.each([
    ['As part of our interview process, we may use AI notetakers to transcribe conversations for accuracy and efficiency. Please indicate your consent.'],
    ['By providing your phone number you agree to receive informational text messages from Lava.'],
    ['I agree to be contacted about future opportunities'],
    ['I consent to join the talent community'],
    ['Opt in to job alerts'],
    ['I agree that my interview may be recorded'],
  ])('choice: %s', (label) => {
    expect(kind(label)).toBe('choice');
  });

  it.each([
    ['I consent to a background check'],
    ['I authorize a credit check'],
    ['I agree to a pre-employment drug screening'],
    // 碰到工作授权 / 薪资 / EEO：是真问题，不是走过场的确认
    ['I certify that I am authorized to work in the U.S.'],
    ['I confirm I will not require visa sponsorship'],
    ['I acknowledge the salary range for this role'],
    ['I consent to sharing my gender and race'],
  ])('left to me: %s', (label) => {
    expect(kind(label)).toBeUndefined();
  });

  it('a screening or recording mentioned only in the description also counts', () => {
    expect(kind('I consent', 'We will run a background check before an offer.')).toBeUndefined();
    expect(kind('I acknowledge', 'Interviews may be recorded.')).toBe('choice');
    // Workday 上 Adobe 的条款：隐私声明里说资料会给第三方“做背景调查”
    expect(
      kind('Check this box to confirm the statement above.', 'Adobe may share information collected from me with trusted third parties … (such as conducting background checks and for fraud prevention and detection purposes).'),
    ).toBeUndefined();
  });
});

describe('agreeOptionIndex', () => {
  it.each([
    [['Yes', 'No'], 0],
    [['Select...', 'No', 'Yes'], 2],
    [['I will read the arbitration agreement below.'], 0],
    [['I understand and agree to the terms of the Agreement to Arbitrate set forth above.'], 0],
    [['Yes, I consent', 'No, I do not consent'], 0],
    [['I disagree', 'I agree'], 1],
    [['I agree', 'I need more time to review'], 0],
    [['Acknowledged', "I don't acknowledge"], 0],
  ] as const)('%j → %i', (options, index) => {
    expect(agreeOptionIndex(options)).toBe(index);
  });

  it.each([
    [['I certify', 'I agree']], // 两项都像同意
    [['No']],
    [['Select...']],
    [[]],
    [['Option A', 'Option B']],
  ] as const)('%j → nothing', (options) => {
    expect(agreeOptionIndex(options)).toBeUndefined();
  });
});
