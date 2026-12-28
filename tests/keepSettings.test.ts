// 默认值改成关以后（2026-12-27）：以前就在用的保持开着，新用户是关的，自己设过的不动（lib/background/keepSettings.ts）
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { keepOldSettings } from '@/lib/background/keepSettings';
import { getAutomation, getStoredAutomation, profileItem, savePagesItem, setAutomation } from '@/utils/storage';
import { testProfile } from './testProfile';

const settings = async () => ({
  savePages: await savePagesItem.getValue(),
  exportFiles: (await getAutomation()).exportFiles,
});
const OFF = { savePages: false, exportFiles: false };
const ON = { savePages: true, exportFiles: true };

beforeEach(() => fakeBrowser.reset());

describe('keepOldSettings', () => {
  it('leaves everything off for a new user, also after they save a profile', async () => {
    expect(await keepOldSettings()).toBe(false);
    await profileItem.setValue(testProfile());
    expect(await keepOldSettings()).toBe(false); // 后台下次醒来
    expect(await settings()).toEqual(OFF);
  });

  it('turns them on for someone who already had a profile, and changes no other default', async () => {
    await profileItem.setValue(testProfile());
    expect(await keepOldSettings()).toBe(true);
    expect(await settings()).toEqual(ON);
    expect(await getStoredAutomation()).toEqual({ exportFiles: true });
  });

  it('does not touch what they had turned off', async () => {
    await profileItem.setValue(testProfile());
    await savePagesItem.setValue(false);
    await setAutomation({ ...(await getAutomation()), saveRepeated: false, exportFiles: false });
    await keepOldSettings();
    expect(await settings()).toEqual(OFF);
    expect((await getAutomation()).saveRepeated).toBe(false);
  });

  it('runs once: turning them off later stays off', async () => {
    await profileItem.setValue(testProfile());
    await keepOldSettings();
    await savePagesItem.setValue(false);
    expect(await keepOldSettings()).toBe(false);
    expect(await settings()).toEqual({ ...OFF, exportFiles: true });
  });
});
