import { describe, expect, it } from 'vitest';
import { companyKey, jobKey } from '@/utils/ids';

describe('jobKey', () => {
  it.each([
    ['Lever JD page and apply page', 'https://jobs.lever.co/acme/abc-123', 'https://jobs.lever.co/acme/abc-123/apply'],
    ['Ashby application suffix', 'https://jobs.ashbyhq.com/acme/uuid', 'https://jobs.ashbyhq.com/acme/uuid/application'],
    ['tracking params', 'https://job-boards.greenhouse.io/acme/jobs/1', 'https://job-boards.greenhouse.io/acme/jobs/1?gh_src=abc&utm_source=linkedin'],
    ['hash and trailing slash', 'https://jobs.lever.co/acme/abc', 'https://jobs.lever.co/acme/abc/#apply'],
    ['param order', 'https://boards.greenhouse.io/embed/job_app?for=acme&token=1', 'https://boards.greenhouse.io/embed/job_app?token=1&for=acme'],
  ])('treats %s as the same job', (_name, a, b) => {
    expect(jobKey(a)).toBe(jobKey(b));
  });

  it.each([
    ['direct link', 'https://job-boards.greenhouse.io/discord/jobs/8948573002'],
    ['old domain', 'https://boards.greenhouse.io/discord/jobs/8948573002?gh_jid=8948573002'],
    ['embedded iframe', 'https://job-boards.greenhouse.io/embed/job_app?for=discord&validityToken=b_JALKe%3D%3D&token=8948573002'],
    ['old embedded iframe', 'https://boards.greenhouse.io/embed/job_app?token=8948573002&for=discord'],
    ['tracking params and hash', 'https://job-boards.greenhouse.io/discord/jobs/8948573002/?gh_src=abc#app'],
  ])('maps a Greenhouse %s to the direct link', (_name, url) => {
    expect(jobKey(url)).toBe('https://job-boards.greenhouse.io/discord/jobs/8948573002');
  });

  it.each([
    ['JD page', 'https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced/job/San-Jose/XMLNAME-2027-University-Graduate---Software-Engineer_R172083'],
    ['apply page', 'https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced/job/San-Jose/XMLNAME-2027-University-Graduate---Software-Engineer_R172083/apply'],
    ['apply manually', 'https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced/job/San-Jose/XMLNAME-2027-University-Graduate---Software-Engineer_R172083/apply/applyManually'],
    ['canonical link (no location)', 'https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced/job/XMLNAME-2027-University-Graduate---Software-Engineer_R172083'],
    ['link without a language', 'https://Adobe.wd5.myworkdayjobs.com/external_experienced/job/San-Jose/XMLNAME-2027-University-Graduate---Software-Engineer_R172083?source=LinkedIn'],
    ['details link', 'https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced/details/XMLNAME-2027-University-Graduate---Software-Engineer_R172083/'],
  ])('maps a Workday %s to one key', (_name, url) => {
    expect(jobKey(url)).toBe(
      'https://adobe.wd5.myworkdayjobs.com/external_experienced/job/XMLNAME-2027-University-Graduate---Software-Engineer_R172083',
    );
  });

  it('keeps different Workday jobs and sites apart, and leaves other Workday pages alone', () => {
    const job = (site: string, slug: string) => jobKey(`https://visa.wd5.myworkdayjobs.com/en-US/${site}/job/${slug}`);
    expect(job('Visa', 'Software-Engineer_REF088586W')).not.toBe(job('Visa', 'Software-Engineer_REF088530W-2'));
    expect(job('Visa', 'Software-Engineer_REF088586W')).not.toBe(job('Visa_Early_Careers', 'Software-Engineer_REF088586W'));
    expect(jobKey('https://visa.wd5.myworkdayjobs.com/en-US/Visa')).toBe('https://visa.wd5.myworkdayjobs.com/en-US/Visa');
  });

  it('leaves Greenhouse pages that are not a job alone', () => {
    expect(jobKey('https://job-boards.greenhouse.io/discord')).toBe('https://job-boards.greenhouse.io/discord');
    expect(jobKey('https://job-boards.greenhouse.io/embed/job_app?for=discord')).toBe(
      'https://job-boards.greenhouse.io/embed/job_app?for=discord',
    );
  });

  it('keeps params that identify the job', () => {
    expect(jobKey('https://boards.greenhouse.io/embed/job_app?for=acme&token=1')).not.toBe(
      jobKey('https://boards.greenhouse.io/embed/job_app?for=acme&token=2'),
    );
    expect(jobKey('https://acme.com/careers?gh_jid=1')).toContain('gh_jid=1');
  });

  it('produces a readable URL with no leftover "?"', () => {
    expect(jobKey('https://jobs.lever.co/acme/abc/apply?lever-source=LinkedIn')).toBe('https://jobs.lever.co/acme/abc');
  });

  it('throws on an invalid URL', () => {
    expect(() => jobKey('not a url')).toThrow();
  });
});

describe('companyKey', () => {
  it.each([
    ['Acme, Inc.', 'acme'],
    ['ACME', 'acme'],
    ['Acme LLC', 'acme'],
    ['Acme Co.', 'acme'],
    ['Procter & Gamble', 'procter and gamble'],
    ['Café Labs', 'cafe labs'],
    ['Coinbase', 'coinbase'], // "co" 只在独立成词时去掉
  ])('%s → %s', (name, key) => {
    expect(companyKey(name)).toBe(key);
  });
});
