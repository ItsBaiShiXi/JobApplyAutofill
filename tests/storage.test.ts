import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { parseProfile } from '@/utils/profile';
import { deleteDoc, getDoc, listDocs, profileItem, saveDoc, type StoredDoc } from '@/utils/storage';

beforeEach(() => {
  fakeBrowser.reset();
});

const doc = (id: string, overrides: Partial<StoredDoc> = {}): StoredDoc => ({
  id,
  kind: 'resume',
  fileName: `${id}.pdf`,
  mime: 'application/pdf',
  tags: ['swe'],
  updatedAt: 1,
  base64: 'JVBERi0xLjQK',
  text: 'Ada Lovelace — Engineer',
  ...overrides,
});

describe('profileItem', () => {
  it('is null until a profile is saved', async () => {
    expect(await profileItem.getValue()).toBeNull();
  });

  it('stores and reads back a profile', async () => {
    const parsed = parseProfile({
      personal: {
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@example.com',
        phone: '555-0100',
        location: { city: 'SF', state: 'CA', country: 'US' },
      },
      workAuth: { usCitizen: true, authorizedUS: true, needsSponsorshipNow: false, needsSponsorshipFuture: false },
    });
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
    await profileItem.setValue(parsed.profile);
    expect(await profileItem.getValue()).toEqual(parsed.profile);
  });
});

describe('documents', () => {
  it('saves a doc and lists only its metadata', async () => {
    await saveDoc(doc('resume-default'));
    expect(await getDoc('resume-default')).toEqual(doc('resume-default'));

    const list = await listDocs();
    expect(list).toEqual([
      { id: 'resume-default', kind: 'resume', fileName: 'resume-default.pdf', mime: 'application/pdf', tags: ['swe'], updatedAt: 1 },
    ]);
    expect(list[0]).not.toHaveProperty('base64');
  });

  it('replaces a doc with the same id without duplicating it in the index', async () => {
    await saveDoc(doc('resume-default'));
    await saveDoc(doc('resume-ml', { tags: ['ml'] }));
    await saveDoc(doc('resume-default', { fileName: 'new.pdf', updatedAt: 2 }));

    const list = await listDocs();
    expect(list.map((d) => d.id).sort()).toEqual(['resume-default', 'resume-ml']);
    expect((await getDoc('resume-default'))?.fileName).toBe('new.pdf');
  });

  it('deletes both the content and the index entry', async () => {
    await saveDoc(doc('resume-default'));
    await saveDoc(doc('resume-ml'));
    await deleteDoc('resume-default');

    expect(await getDoc('resume-default')).toBeNull();
    expect((await listDocs()).map((d) => d.id)).toEqual(['resume-ml']);
  });

  it.each(['Resume Default', 'résumé', '../x', ''])('rejects invalid id %j', async (id) => {
    await expect(saveDoc(doc(id))).rejects.toThrow(/invalid doc id/);
    expect(await listDocs()).toEqual([]);
  });
});
