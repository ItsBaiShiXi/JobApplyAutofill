import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { editDoc } from '@/lib/docs/editDoc';
import {
  getApplication,
  listQueue,
  putQueueItem,
  resetDbConnectionForTests,
  upsertApplication,
  type QueueItem,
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

const queueItem = (id: string, resumeId?: string): QueueItem => ({
  id,
  url: id,
  company: 'Acme',
  title: 'SWE',
  resumeId,
  priority: 1,
  source: 'duet',
  status: 'queued',
  addedAt: 1,
});

const URL_A = 'https://jobs.lever.co/acme/a';

describe('editDoc', () => {
  it('renames the document and every queue / application reference to it', async () => {
    await putQueueItem(queueItem('https://jobs.lever.co/acme/1', 'resume-default'));
    await putQueueItem(queueItem('https://jobs.lever.co/acme/2', 'resume-robotics'));
    await putQueueItem(queueItem('https://jobs.lever.co/acme/3'));
    await upsertApplication({
      url: URL_A,
      company: 'Acme',
      title: 'SWE',
      ats: 'lever',
      resumeId: 'resume-default',
      filledFields: 1,
      unfilledLabels: [],
      llmAnswers: [],
      status: 'filled',
    });

    const result = await editDoc('resume-default', { id: 'resume-swe' });

    expect(result.doc.id).toBe('resume-swe');
    expect(result.renamedReferences).toEqual({ queue: 1, applications: 1 });
    expect(await getDoc('resume-swe')).not.toBeNull();

    const byUrl = Object.fromEntries((await listQueue()).map((q) => [q.url, q.resumeId]));
    expect(byUrl).toEqual({
      'https://jobs.lever.co/acme/1': 'resume-swe',
      'https://jobs.lever.co/acme/2': 'resume-robotics', // 引用别的简历的不动
      'https://jobs.lever.co/acme/3': undefined,
    });
    expect((await getApplication(URL_A))?.resumeId).toBe('resume-swe');
  });

  it('does not touch references when the id is unchanged', async () => {
    await putQueueItem(queueItem('https://jobs.lever.co/acme/1', 'resume-default'));
    const result = await editDoc('resume-default', { fileName: 'Shengzhe_Zhang_Resume.pdf' });
    expect(result.renamedReferences).toBeNull();
    expect((await listQueue())[0]?.resumeId).toBe('resume-default');
  });

  it('leaves references alone when the rename is rejected', async () => {
    await putQueueItem(queueItem('https://jobs.lever.co/acme/1', 'resume-default'));
    await expect(editDoc('resume-default', { id: 'Not Valid' })).rejects.toThrow(/invalid doc id/);
    expect((await listQueue())[0]?.resumeId).toBe('resume-default');
  });
});
