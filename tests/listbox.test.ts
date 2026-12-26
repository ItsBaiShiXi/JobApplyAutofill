// @vitest-environment jsdom
// 按钮形式的下拉框（lib/engine/listbox.ts）：点开、按文字挑一项、等按钮上的字变成它；挑不出来收起、不动选中项。
import { beforeEach, describe, expect, it } from 'vitest';
import { FillError } from '@/lib/engine/fillError';
import { chooseFromListbox, isListboxButton, listboxButtonValue, readListboxOptions } from '@/lib/engine/listbox';

type Widget = { button: HTMLButtonElement; escapes: () => number };

/**
 * 一个下拉框：点按钮在 body 下画出列表；takes=false 时点选项页面不收下；
 * keep=true 时列表元素一直在页面上（空的），点开才往里放选项
 */
function widget({ options = ['Yes', 'No'], controls = false, takes = true, opens = true, keep = false } = {}): Widget {
  document.body.innerHTML = `<label for="q">Do you agree?</label><button id="q" type="button" aria-haspopup="listbox" value="">Select One</button>`;
  const button = document.querySelector('button') as HTMLButtonElement;
  let escapes = 0;
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    escapes++;
    document.getElementById('popup')?.remove();
  });
  const kept = keep ? document.createElement('ul') : undefined;
  if (kept) {
    kept.id = 'popup';
    kept.setAttribute('role', 'listbox');
    document.body.append(kept);
  }
  button.addEventListener('click', () => {
    if (!opens) return;
    const list = kept ?? document.createElement('ul');
    list.id = 'popup';
    list.setAttribute('role', 'listbox');
    if (controls) button.setAttribute('aria-controls', 'popup');
    for (const text of options) {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.innerHTML = `<div>${text}</div>`;
      li.addEventListener('click', () => {
        if (!takes) return;
        button.textContent = text;
        button.value = `id-${text}`;
        list.remove();
      });
      list.append(li);
    }
    document.body.append(list);
  });
  return { button, escapes: () => escapes };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('listboxButtonValue', () => {
  it('reads the chosen option; a placeholder or an empty value is no answer', () => {
    const { button } = widget();
    expect(isListboxButton(button)).toBe(true);
    expect(listboxButtonValue(button)).toBeUndefined();
    button.textContent = 'No';
    button.value = 'abc';
    expect(listboxButtonValue(button)).toBe('No');
    button.value = ''; // Workday 存选中项 id 的 value 是空的：没选
    expect(listboxButtonValue(button)).toBeUndefined();
    const plain = document.createElement('button');
    expect(isListboxButton(plain)).toBe(false);
  });
});

describe('chooseFromListbox', () => {
  it('opens the list, picks by text and waits for the button to show it', async () => {
    const { button } = widget({ options: ['Select One', 'Yes', 'No'] });
    const seen: string[][] = [];
    const picked = await chooseFromListbox(button, (texts) => {
      seen.push(texts);
      return texts.indexOf('No');
    });
    expect(picked).toBe('No');
    expect(seen).toEqual([['Select One', 'Yes', 'No']]);
    expect(button.textContent).toBe('No');
  });

  it('ignores lists that were already on the page (the chosen items of a search box)', async () => {
    const { button } = widget();
    const other = document.createElement('ul');
    other.setAttribute('role', 'listbox');
    other.innerHTML = '<li role="option">United States of America (+1)</li>';
    document.body.prepend(other);
    expect(await chooseFromListbox(button, (texts) => (texts.includes('Yes') ? texts.indexOf('Yes') : undefined))).toBe('Yes');
  });

  it('follows aria-controls to a list that stays on the page and only gets options when open', async () => {
    const { button } = widget({ controls: true, keep: true });
    expect(await chooseFromListbox(button, (texts) => texts.indexOf('No'))).toBe('No');
  });

  it('closes the list and changes nothing when no option fits', async () => {
    const w = widget();
    expect(await chooseFromListbox(w.button, () => undefined)).toBeUndefined();
    expect(w.escapes()).toBe(1);
    expect(document.getElementById('popup')).toBeNull();
    expect(listboxButtonValue(w.button)).toBeUndefined();
  });

  it('reads the options without choosing', async () => {
    const w = widget({ options: ['Male', 'Female', 'I do not wish to answer'] });
    expect(await readListboxOptions(w.button)).toEqual(['Male', 'Female', 'I do not wish to answer']);
    expect(document.getElementById('popup')).toBeNull();
  });

  it('fails when the list does not open, or the page does not take the option', async () => {
    const closed = widget({ opens: false });
    await expect(chooseFromListbox(closed.button, () => 0, { timeout: 50 })).rejects.toThrow(FillError);
    await expect(chooseFromListbox(closed.button, () => 0, { timeout: 50 })).rejects.toThrow(/did not open/);

    const stubborn = widget({ takes: false });
    const failure = chooseFromListbox(stubborn.button, () => 1, { timeout: 300 });
    await expect(failure).rejects.toThrow(/did not take the option "No"/);
    expect(stubborn.escapes()).toBe(1);
  });
});
