// @vitest-environment jsdom
// 联想输入框（Lever 的 Current location）。页面这边照 Lever 的 retrieveLocations.js 写了一个替身：
// input 时显示列表框，keydown 后（防抖）搜索并画出联想项，mousedown 选中，列表开着时失焦就清空输入框。
import { afterEach, describe, expect, it } from 'vitest';
import type { FieldDescriptor } from '@/lib/adapters/types';
import { FillError } from '@/lib/engine/fillError';
import { chooseSuggestion } from '@/lib/engine/suggest';
import { fillField } from '@/lib/fill/fillForm';
import { testProfile } from './testProfile';

function leverLocation(search: (text: string) => string[], delay = 20) {
  document.body.innerHTML = `
    <label for="loc">Current location</label><input id="loc" class="location-input">
    <div class="box" style="display: none"><div class="results"></div></div>`;
  const input = document.querySelector<HTMLInputElement>('#loc');
  const box = document.querySelector<HTMLElement>('.box');
  const list = document.querySelector<HTMLElement>('.results');
  if (!input || !box || !list) throw new Error('setup');
  const shown = () => box.style.display !== 'none';
  const hide = () => {
    box.style.display = 'none';
    list.replaceChildren();
  };
  input.addEventListener('input', () => {
    box.style.display = 'flex';
  });
  input.addEventListener('keydown', () => {
    setTimeout(() => {
      list.replaceChildren(
        ...search(input.value).map((name, i) => {
          const item = document.createElement('div');
          item.className = 'dropdown-location';
          item.id = `location-${i}`;
          item.textContent = name;
          return item;
        }),
      );
    }, delay);
  });
  input.addEventListener('blur', () => {
    if (!shown()) return;
    hide();
    input.value = '';
  });
  document.addEventListener('mousedown', (event) => {
    const item = event.target instanceof Element ? event.target.closest('.dropdown-location') : null;
    if (!item) return;
    input.value = item.textContent ?? '';
    hide();
  });
  return { input, list, shown, suggestions: { list, item: '.dropdown-location' } };
}

const SF = ['San Francisco, CA, USA', 'San Francisco, Jinotepe, Carazo, NIC', 'South San Francisco, CA, USA'];
const WANTED = ['San Francisco, CA', 'San Francisco, California, United States', 'San Francisco, CA, USA'];

afterEach(() => {
  document.body.innerHTML = '';
});

describe('chooseSuggestion', () => {
  it('types, waits for the suggestions and picks the exact one', async () => {
    const searched: string[] = [];
    const page = leverLocation((q) => {
      searched.push(q);
      return SF;
    });
    const picked = await chooseSuggestion(page.input, page.suggestions, WANTED, { search: 'San Francisco, CA', mode: 'strict' });
    expect(searched).toEqual(['San Francisco, CA']);
    expect(picked).toBe('San Francisco, CA, USA');
    expect(page.input.value).toBe('San Francisco, CA, USA');
    expect(page.shown()).toBe(false);
  });

  it('nothing matches exactly: clears the box instead of leaving half-typed text', async () => {
    const page = leverLocation(() => ['South San Francisco, CA, USA', 'San Francisco, Campeche, MEX']);
    const result = chooseSuggestion(page.input, page.suggestions, WANTED, { search: 'San Francisco, CA', mode: 'strict' });
    await expect(result).rejects.toThrow(/no suggestion matches/);
    await expect(result).rejects.toBeInstanceOf(FillError);
    expect(page.input.value).toBe('');
    expect(page.shown()).toBe(false);
  });

  it('no suggestions at all: gives up after the timeout and clears the box', async () => {
    const page = leverLocation(() => []);
    const result = chooseSuggestion(page.input, page.suggestions, WANTED, { search: 'Atlantis', timeout: 100 });
    await expect(result).rejects.toThrow(/no suggestions for "Atlantis"/);
    expect(page.input.value).toBe('');
  });

  it('searches once more when the first search brings nothing back', async () => {
    let calls = 0;
    const page = leverLocation(() => (++calls === 1 ? [] : SF));
    const picked = await chooseSuggestion(page.input, page.suggestions, WANTED, {
      search: 'San Francisco, CA',
      mode: 'strict',
      timeout: 100,
    });
    expect(calls).toBe(2);
    expect(picked).toBe('San Francisco, CA, USA');
  });

  it('ignores suggestions left over from an earlier search', async () => {
    const page = leverLocation(() => ['Seattle, WA, USA'], 50);
    const old = document.createElement('div');
    old.className = 'dropdown-location';
    old.textContent = 'San Francisco, CA, USA';
    page.list.append(old);
    const result = chooseSuggestion(page.input, page.suggestions, ['Seattle, WA, USA'], { search: 'Seattle, WA', mode: 'strict' });
    await expect(result).resolves.toBe('Seattle, WA, USA');
  });

  it('cancelling (the content script went away) is not reported as a fill failure', async () => {
    const page = leverLocation(() => SF, 1000);
    const controller = new AbortController();
    const result = chooseSuggestion(page.input, page.suggestions, WANTED, { search: 'San Francisco, CA', signal: controller.signal });
    controller.abort(new Error('invalidated'));
    await expect(result).rejects.toThrow('invalidated');
    await expect(result).rejects.not.toBeInstanceOf(FillError);
  });
});

describe('fillField with suggestions', () => {
  const field = (page: ReturnType<typeof leverLocation>): FieldDescriptor => ({
    el: page.input,
    label: 'Current location',
    kind: 'text',
    required: false,
    profileKey: 'personal.location.cityState',
    suggestions: page.suggestions,
  });

  it('searches the profile city and picks Lever\'s "City, ST, USA"', async () => {
    const page = leverLocation((q) => (q === 'San Francisco, CA' ? SF : []));
    const result = await fillField(field(page), testProfile());
    expect(result).toMatchObject({ status: 'filled', value: 'San Francisco, CA, USA' });
    expect(page.input.value).toBe('San Francisco, CA, USA');
  });

  it('a city outside the US that Lever writes differently is left for me', async () => {
    const page = leverLocation(() => ['Toronto, ON, CAN']);
    const toronto = testProfile((x) => {
      if (x.personal) x.personal.location = { city: 'Toronto', state: 'ON', country: 'Canada', zip: '' };
    });
    const result = await fillField(field(page), toronto);
    expect(result).toMatchObject({ status: 'unfilled' });
    expect(result.reason).toMatch(/no suggestion matches/);
    expect(page.input.value).toBe('');
  });

  it('a location already picked is kept', async () => {
    const page = leverLocation(() => SF);
    page.input.value = 'Oakland, CA, USA';
    expect(await fillField(field(page), testProfile())).toMatchObject({ status: 'kept', value: 'Oakland, CA, USA' });
  });
});
