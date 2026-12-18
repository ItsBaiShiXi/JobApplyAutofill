import { describe, expect, it } from 'vitest';
import { ATS_MATCHES, atsFromUrl } from '@/lib/adapters/ats';

describe('atsFromUrl', () => {
  it.each([
    ['https://job-boards.greenhouse.io/acme/jobs/1234567', 'greenhouse'],
    ['https://boards.greenhouse.io/embed/job_app?for=acme&token=123', 'greenhouse'],
    ['https://jobs.lever.co/acme/abc-123/apply', 'lever'],
    ['https://jobs.ashbyhq.com/acme/uuid/application', 'ashby'],
    ['https://acme.wd5.myworkdayjobs.com/en-US/careers/job/123', 'workday'],
  ])('%s → %s', (url, ats) => {
    expect(atsFromUrl(new URL(url))).toBe(ats);
  });

  it.each([
    'https://evil-myworkdayjobs.com/x', // 仿冒域名：必须是 .myworkdayjobs.com 的子域名
    'https://www.linkedin.com/jobs/view/123',
    'https://job-boards.eu.greenhouse.io/acme/jobs/1', // 只投美国岗位，不支持欧洲域名
    'http://jobs.lever.co/acme/1', // 只认 https
  ])('does not match %s', (url) => {
    expect(atsFromUrl(new URL(url))).toBeUndefined();
  });
});

it('ATS_MATCHES has one https pattern per host', () => {
  expect(ATS_MATCHES).toEqual([
    'https://boards.greenhouse.io/*',
    'https://job-boards.greenhouse.io/*',
    'https://jobs.lever.co/*',
    'https://jobs.ashbyhq.com/*',
    'https://*.myworkdayjobs.com/*',
  ]);
});
