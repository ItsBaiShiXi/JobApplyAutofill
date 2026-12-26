// @vitest-environment jsdom
// ARIA combobox（Ashby 的地点）。页面替身照 Ashby 的行为写：输入后（等一会儿“联网”）在 body 末尾画一个
// role=listbox 的浮层，输入框的 aria-controls 指向它；每次搜索都重新画选项；点选项写进输入框、收起列表。
import { afterEach, describe, expect, it } from 'vitest';
import type { FieldDescriptor } from '@/lib/adapters/types';
import { chooseAriaOption, chooseListedOption, isAriaCombobox, isSelectOnly } from '@/lib/engine/combobox';
import { FillError } from '@/lib/engine/fillError';
import { fillField } from '@/lib/fill/fillForm';
import { testProfile } from './testProfile';

function ashbyLocation(search: (text: string) => string[], { delay = 20, takeClicks = true } = {}) {
  document.body.innerHTML = `
    <div data-field-path="_systemfield_location">
      <label for="_systemfield_location">Location</label>
      <input role="combobox" aria-autocomplete="list" aria-expanded="false" placeholder="Start typing...">
    </div>`;
  const input = document.querySelector<HTMLInputElement>('input');
  if (!input) throw new Error('setup');
  let renders = 0;
  const close = () => {
    document.getElementById('listbox')?.remove();
    input.removeAttribute('aria-controls');
    input.setAttribute('aria-expanded', 'false');
  };
  const open = (results: string[]) => {
    close();
    const list = document.createElement('div');
    list.id = 'listbox';
    list.setAttribute('role', 'listbox');
    list.replaceChildren(
      ...results.map((text) => {
        const option = document.createElement('div');
        option.setAttribute('role', 'option');
        option.id = `option-${++renders}`;
        option.textContent = text;
        return option;
      }),
    );
    document.body.append(list); // 浮层不在题目里
    input.setAttribute('aria-controls', list.id);
    input.setAttribute('aria-expanded', 'true');
  };
  const searched: string[] = [];
  input.addEventListener('input', () => {
    const query = input.value;
    if (!query) return close();
    searched.push(query);
    setTimeout(() => {
      const results = search(query);
      if (results.length > 0) open(results);
    }, delay);
  });
  document.addEventListener('click', (event) => {
    const option = event.target instanceof Element ? event.target.closest('[role=option]') : null;
    if (!option || !takeClicks) return;
    input.value = option.textContent ?? '';
    close();
  });
  const field: FieldDescriptor = {
    el: input,
    label: 'Location',
    kind: 'combobox',
    required: true,
    profileKey: 'personal.location.cityState',
  };
  return { input, searched, open, field, expanded: () => input.getAttribute('aria-expanded') === 'true' };
}

const SF = [
  'San Francisco, California, United States',
  'San Francisco Bay Area, California, United States',
  'San Francisco, Córdoba, Argentina',
];
const WANTED = ['San Francisco, CA', 'San Francisco, California, United States'];

afterEach(() => {
  document.body.innerHTML = '';
});

describe('chooseAriaOption', () => {
  it('types, finds the list through aria-controls and picks the exact option', async () => {
    const page = ashbyLocation(() => SF);
    const picked = await chooseAriaOption(page.input, WANTED, { search: 'San Francisco, CA', mode: 'strict' });
    expect(picked).toBe('San Francisco, California, United States');
    expect(page.input.value).toBe('San Francisco, California, United States');
    expect(page.expanded()).toBe(false);
    expect(page.searched).toEqual(['San Francisco, CA']);
  });

  it('nothing matches exactly: clears the box instead of leaving half-typed text', async () => {
    const page = ashbyLocation(() => ['San Francisco Bay Area, California, United States', 'South San Francisco, California, United States']);
    const result = chooseAriaOption(page.input, WANTED, { search: 'San Francisco, CA', mode: 'strict' });
    await expect(result).rejects.toBeInstanceOf(FillError);
    await expect(result).rejects.toThrow(/no option matches/);
    expect(page.input.value).toBe('');
    expect(page.expanded()).toBe(false);
  });

  it('no options at all: gives up after the timeout and clears the box', async () => {
    const page = ashbyLocation(() => []);
    const result = chooseAriaOption(page.input, WANTED, { search: 'Atlantis', timeout: 100 });
    await expect(result).rejects.toThrow(/no options for "Atlantis"/);
    expect(page.input.value).toBe('');
  });

  it('searches once more when the first search brings nothing back', async () => {
    let calls = 0;
    const page = ashbyLocation(() => (++calls === 1 ? [] : SF));
    const picked = await chooseAriaOption(page.input, WANTED, { search: 'San Francisco, CA', mode: 'strict', timeout: 100 });
    expect(calls).toBe(2);
    expect(picked).toBe('San Francisco, California, United States');
  });

  it('ignores options left over from an earlier search', async () => {
    const page = ashbyLocation(() => ['Seattle, Washington, United States'], { delay: 50 });
    page.open(['San Francisco, California, United States']); // 上一次搜索的结果还开着
    const result = chooseAriaOption(page.input, ['Seattle, Washington, United States', 'San Francisco, California, United States'], {
      search: 'Seattle',
      mode: 'strict',
    });
    await expect(result).resolves.toBe('Seattle, Washington, United States');
  });

  it('the page does not take the click: clears the box', async () => {
    const page = ashbyLocation(() => SF, { takeClicks: false });
    const result = chooseAriaOption(page.input, WANTED, { search: 'San Francisco, CA', mode: 'strict', timeout: 300 });
    await expect(result).rejects.toThrow(/the page did not take the option "San Francisco, California, United States"/);
    expect(page.input.value).toBe('');
  });

  it('cancelling (the content script went away) is not reported as a fill failure', async () => {
    const page = ashbyLocation(() => SF, { delay: 1000 });
    const controller = new AbortController();
    const result = chooseAriaOption(page.input, WANTED, { search: 'San Francisco, CA', signal: controller.signal });
    controller.abort(new Error('invalidated'));
    await expect(result).rejects.toThrow('invalidated');
    await expect(result).rejects.not.toBeInstanceOf(FillError);
  });

  it('tells an ARIA combobox from react-select (whose input is also role=combobox)', () => {
    const page = ashbyLocation(() => SF);
    expect(isAriaCombobox(page.input)).toBe(true);
    document.body.innerHTML = '<div class="select__control"><input id="rs" role="combobox"></div><input id="plain">';
    expect(isAriaCombobox(document.querySelector('#rs') as Element)).toBe(false);
    expect(isAriaCombobox(document.querySelector('#plain') as Element)).toBe(false);
  });
});

describe('fillField with an ARIA combobox', () => {
  it('searches the profile city and picks Ashby\'s "City, State, Country"', async () => {
    const page = ashbyLocation(() => SF);
    const result = await fillField(page.field, testProfile());
    expect(result).toMatchObject({ status: 'filled', value: 'San Francisco, California, United States' });
  });

  it('searches the full name of the place when "City, ST" finds nothing', async () => {
    const page = ashbyLocation((q) => (q === 'San Francisco, CA' ? [] : SF));
    const result = await fillField(page.field, testProfile(), { timeout: 100 });
    expect(result).toMatchObject({ status: 'filled', value: 'San Francisco, California, United States' });
    expect(page.searched).toEqual(['San Francisco, CA', 'San Francisco, CA', 'San Francisco, California, United States']);
  });

  it('a city that is not in the list is left for me, with the box cleared', async () => {
    const page = ashbyLocation(() => ['San Francisco Bay Area, California, United States'], { delay: 5 });
    const result = await fillField(page.field, testProfile());
    expect(result).toMatchObject({ status: 'unfilled' });
    expect(result.reason).toMatch(/no option matches/);
    expect(page.input.value).toBe('');
  });

  it('a location already picked is kept', async () => {
    const page = ashbyLocation(() => SF);
    page.input.value = 'Oakland, California, United States';
    expect(await fillField(page.field, testProfile())).toMatchObject({ status: 'kept', value: 'Oakland, California, United States' });
    expect(page.searched).toEqual([]);
  });
});

/**
 * 只能选的 combobox（Workable 的 “Select an option…”）：readonly 的输入框，打字没用；
 * 点一下在 body 末尾画出列表（aria-controls 一直指着它），点选项写进输入框、收起；按 Esc 收起
 */
function workableSelect(options: string[], { opens = true, takeClicks = true } = {}) {
  document.body.innerHTML = `
    <span id="q-label">Are you legally authorized to work in the United States?</span>
    <input id="q" role="combobox" readonly aria-autocomplete="none" aria-labelledby="q-label"
      aria-controls="q-listbox" aria-expanded="false" placeholder="Select an option…">`;
  const input = document.querySelector<HTMLInputElement>('input');
  if (!input) throw new Error('setup');
  let typed = 0;
  input.addEventListener('input', () => typed++);
  const close = () => {
    document.getElementById('q-listbox')?.remove();
    input.setAttribute('aria-expanded', 'false');
  };
  input.addEventListener('click', () => {
    if (!opens) return;
    const list = document.createElement('ul');
    list.id = 'q-listbox';
    list.setAttribute('role', 'listbox');
    list.replaceChildren(
      ...options.map((text) => {
        const li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.textContent = text;
        li.addEventListener('click', () => {
          if (!takeClicks) return;
          input.value = text;
          close();
        });
        return li;
      }),
    );
    document.body.append(list);
    input.setAttribute('aria-expanded', 'true');
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  const field: FieldDescriptor = { el: input, label: 'Are you legally authorized to work in the United States?', kind: 'combobox', required: true };
  return { input, field, typed: () => typed, expanded: () => input.getAttribute('aria-expanded') === 'true' };
}

describe('chooseListedOption (select-only combobox)', () => {
  it('a readonly combobox is select-only', () => {
    expect(isSelectOnly(workableSelect(['Yes', 'No']).input)).toBe(true);
    expect(isSelectOnly(ashbyLocation(() => SF).input)).toBe(false);
  });

  it('opens the list with a click, reads every option and clicks the chosen one', async () => {
    const page = workableSelect(['Yes', 'No']);
    const seen: string[][] = [];
    const picked = await chooseListedOption(page.input, (texts) => (seen.push(texts), texts.indexOf('No')));
    expect(seen).toEqual([['Yes', 'No']]);
    expect(picked).toBe('No');
    expect(page.input.value).toBe('No');
    expect(page.expanded()).toBe(false);
    expect(page.typed()).toBe(0); // 不往只读框里打字
  });

  it('nothing fits: closes the list and leaves the box alone', async () => {
    const page = workableSelect(['Yes', 'No']);
    expect(await chooseListedOption(page.input, () => undefined)).toBeUndefined();
    expect(page.expanded()).toBe(false);
    expect(page.input.value).toBe('');
  });

  it('the list never opens: FillError', async () => {
    const page = workableSelect(['Yes', 'No'], { opens: false });
    await expect(chooseListedOption(page.input, () => 0, { timeout: 50 })).rejects.toThrow(/the list did not open/);
  });

  it('the page does not take the click: FillError, list closed', async () => {
    const page = workableSelect(['Yes', 'No'], { takeClicks: false });
    await expect(chooseListedOption(page.input, () => 0, { timeout: 300 })).rejects.toThrow(/the page did not take the option "Yes"/);
    expect(page.expanded()).toBe(false);
  });

  it('fillField answers a select-only combobox from the profile', async () => {
    const page = workableSelect(['Select…', 'Yes', 'No']);
    const result = await fillField(page.field, testProfile());
    expect(result).toMatchObject({ status: 'filled', value: 'Yes', match: { key: 'workAuth.authorizedUS' } });
    expect(page.typed()).toBe(0);
  });

  it('fillField: no option fits the profile value → unfilled, nothing typed', async () => {
    const page = workableSelect(['Maybe', 'Later']);
    const result = await fillField(page.field, testProfile());
    expect(result).toMatchObject({ status: 'unfilled', reason: 'no option matches the profile value' });
    expect(page.input.value).toBe('');
  });
});
