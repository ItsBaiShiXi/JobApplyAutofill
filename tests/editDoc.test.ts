import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { editDoc } from '@/lib/docs/editDoc';
import {
  getApplication,
  resetDbConnectionForTests,
  upsertApplication,
} from '@/utils/db';
import { getDoc, saveDoc } from '@/utils/storage';

beforeEach(async () => {
  fakeBrowser.reset();
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory();

  await saveDoc({
    id: 'resume-default',
    kind: 'resume',
    fileName: 'Resume_VersionA_SWE.pdf',
    mime: 'application/pdf',
    tags: [],
    updatedAt: 1,
    base64: 'JVBERi0xLjQK',
    text: 'resume text',
  });
});

const URL_A = 'https://jobs.lever.co/acme/a';
const URL_B = 'https://jobs.lever.co/acme/b';
const filledWith = (url: string, resumeId: string) =>
  upsertApplication({ url, company: 'Acme', title: 'SWE', ats: 'lever', resumeId, filledFields: 1, unfilledLabels: [], llmAnswers: [], status: 'filled' });

describe('editDoc', () => {
  it('renames the document and every application record that used it', async () => {
    await filledWith(URL_A, 'resume-default');
    await filledWith(URL_B, 'resume-robotics');
    const result = await editDoc('resume-default', { id: 'resume-swe' });
    expect(result.doc.id).toBe('resume-swe');
    expect(result.renamedReferences).toBe(1);
    expect(await getDoc('resume-swe')).not.toBeNull();
    expect((await getApplication(URL_A))?.resumeId).toBe('resume-swe');
    expect((await getApplication(URL_B))?.resumeId).toBe('resume-robotics'); // 引用别的简历的不动
  });

  it('leaves the records alone when the id is unchanged, or when the rename is rejected', async () => {
    await filledWith(URL_A, 'resume-default');
    expect((await editDoc('resume-default', { fileName: 'New_Name.pdf' })).renamedReferences).toBeNull();
    await expect(editDoc('resume-default', { id: 'Not Valid' })).rejects.toThrow(/invalid doc id/);
    expect((await getApplication(URL_A))?.resumeId).toBe('resume-default');
  });
});
