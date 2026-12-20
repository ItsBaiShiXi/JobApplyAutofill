// @vitest-environment jsdom
// 按钮组形式的单选（Ashby 的 Yes/No）。页面替身照 Ashby 的行为写：点一个按钮就按下它、松开另一个，
// 再点一次已经按下的按钮会取消选中（所以已经按下的不能再点）。
import { afterEach, describe, expect, it } from 'vitest';
import type { FieldDescriptor } from '@/lib/adapters/types';
import { FillError } from '@/lib/engine/fillError';
import { isPressed, pressedIndex, pressToggle } from '@/lib/engine/toggle';
import { currentValue, fillField } from '@/lib/fill/fillForm';
import { testProfile } from './testProfile';

function yesNo({ ignoreClicks = false } = {}) {
  document.body.innerHTML = `
    <div data-field-path="q1">
      <label class="ashby-application-form-question-title">Are you legally authorized to work in the United States?</label>
      <div class="ashby-application-form-input-yesno">
        <button aria-pressed="false" data-option="yes">Yes</button>
        <button aria-pressed="false" data-option="no">No</button>
        <input type="checkbox" tabindex="-1" name="q1">
      </div>
    </div>`;
  const group = document.querySelector<HTMLElement>('.ashby-application-form-input-yesno');
  const buttons = Array.from(document.querySelectorAll<HTMLElement>('button'));
  if (!group || buttons.length !== 2) throw new Error('setup');
  let clicks = 0;
  for (const button of buttons) {
    button.addEventListener('click', () => {
      clicks++;
      if (ignoreClicks) return;
      const wasPressed = button.getAttribute('aria-pressed') === 'true';
      for (const b of buttons) b.setAttribute('aria-pressed', 'false');
      if (!wasPressed) button.setAttribute('aria-pressed', 'true');
    });
  }
  const field: FieldDescriptor = {
    el: group,
    label: 'Are you legally authorized to work in the United States?',
    kind: 'radio',
    required: true,
    options: ['Yes', 'No'],
    buttons,
  };
  return { buttons, field, clicks: () => clicks };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('pressToggle', () => {
  it('presses the button and waits for the page to mark it', async () => {
    const page = yesNo();
    expect(pressedIndex(page.buttons)).toBeUndefined();
    await pressToggle(page.buttons[1] as HTMLElement, 'q');
    expect(pressedIndex(page.buttons)).toBe(1);
  });

  it('does not click a button that is already pressed (a second click would undo it)', async () => {
    const page = yesNo();
    await pressToggle(page.buttons[0] as HTMLElement, 'q');
    await pressToggle(page.buttons[0] as HTMLElement, 'q');
    expect(page.clicks()).toBe(1);
    expect(pressedIndex(page.buttons)).toBe(0);
  });

  it('the page ignores the click: FillError with the question', async () => {
    const page = yesNo({ ignoreClicks: true });
    const result = pressToggle(page.buttons[0] as HTMLElement, 'Authorized?', { timeout: 50 });
    await expect(result).rejects.toBeInstanceOf(FillError);
    await expect(result).rejects.toThrow('Authorized?: the page did not take the click on "Yes"');
  });
});

describe('fillField with a Yes/No button pair', () => {
  it('answers with the button for the profile value', async () => {
    const page = yesNo();
    const result = await fillField(page.field, testProfile());
    expect(result).toMatchObject({ status: 'filled', value: 'Yes', match: { key: 'workAuth.authorizedUS' } });
    expect(page.buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    expect(currentValue(page.field)).toBe('Yes');
  });

  it('an answer already given is kept, not clicked again', async () => {
    const page = yesNo();
    page.buttons[1]?.setAttribute('aria-pressed', 'true');
    expect(await fillField(page.field, testProfile())).toMatchObject({ status: 'kept', value: 'No' });
    expect(page.clicks()).toBe(0);
  });

  it('the hidden checkbox does not count as an answer', () => {
    const page = yesNo();
    const hidden = document.querySelector<HTMLInputElement>('input[type=checkbox]');
    if (hidden) hidden.checked = true;
    expect(currentValue(page.field)).toBeUndefined();
  });

  it('the page ignores the click: unfilled with the reason', async () => {
    const page = yesNo({ ignoreClicks: true });
    const result = await fillField(page.field, testProfile(), { timeout: 50 });
    expect(result).toMatchObject({ status: 'unfilled', reason: 'the page did not take the click on "Yes"' });
  });
});

/**
 * ARIA 单选（Workable）：fieldset[role=radiogroup] 里每个选项是 role=radio 的 div，选中的 aria-checked="true"；
 * 原生 radio 藏在里面（aria-hidden）。点 div 选中它、取消别的；再点已选中的不会取消（和原生单选一样）
 */
function workableRadios({ ignoreClicks = false } = {}) {
  document.body.innerHTML = `
    <span id="q">Are you legally authorized to work in the United States?</span>
    <fieldset role="radiogroup" aria-labelledby="q">
      <div role="radio" aria-checked="false" aria-labelledby="q yes"><input type="radio" name="a" aria-hidden="true"><span id="yes">Yes</span></div>
      <div role="radio" aria-checked="false" aria-labelledby="q no"><input type="radio" name="a" aria-hidden="true"><span id="no">No</span></div>
    </fieldset>`;
  const group = document.querySelector<HTMLElement>('fieldset');
  const radios = Array.from(document.querySelectorAll<HTMLElement>('[role=radio]'));
  if (!group || radios.length !== 2) throw new Error('setup');
  let clicks = 0;
  for (const radio of radios) {
    radio.addEventListener('click', () => {
      clicks++;
      if (ignoreClicks) return;
      for (const r of radios) r.setAttribute('aria-checked', String(r === radio));
    });
  }
  const field: FieldDescriptor = {
    el: group,
    label: 'Are you legally authorized to work in the United States?',
    kind: 'radio',
    required: true,
    options: ['Yes', 'No'],
    buttons: radios,
  };
  return { radios, field, clicks: () => clicks };
}

describe('ARIA radios (role=radio, aria-checked)', () => {
  it('isPressed reads aria-checked on role=radio and aria-pressed on buttons', () => {
    const radio = document.createElement('div');
    radio.setAttribute('role', 'radio');
    radio.setAttribute('aria-pressed', 'true'); // role=radio 不看 aria-pressed
    expect(isPressed(radio)).toBe(false);
    radio.setAttribute('aria-checked', 'true');
    expect(isPressed(radio)).toBe(true);
    const button = document.createElement('button');
    button.setAttribute('aria-checked', 'true'); // 按钮不看 aria-checked
    expect(isPressed(button)).toBe(false);
  });

  it('fillField clicks the radio for the profile value and waits for aria-checked', async () => {
    const page = workableRadios();
    const result = await fillField(page.field, testProfile());
    expect(result).toMatchObject({ status: 'filled', value: 'Yes', match: { key: 'workAuth.authorizedUS' } });
    expect(page.radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(currentValue(page.field)).toBe('Yes');
  });

  it('an answer already chosen is kept', async () => {
    const page = workableRadios();
    page.radios[1]?.setAttribute('aria-checked', 'true');
    expect(await fillField(page.field, testProfile())).toMatchObject({ status: 'kept', value: 'No' });
    expect(page.clicks()).toBe(0);
  });

  it('the page ignores the click: unfilled with the reason', async () => {
    const page = workableRadios({ ignoreClicks: true });
    const result = await fillField(page.field, testProfile(), { timeout: 50 });
    expect(result).toMatchObject({ status: 'unfilled', reason: 'the page did not take the click on "Yes"' });
  });

  it('a label inside the radio is what gets clicked: the page listens to the hidden radio', async () => {
    // Workable 的 YES/NO（真实页面上点外层 div 没反应）：role=radio > label > 藏着的 radio + 文字；
    // 页面只听 radio 的 change，点 label 才会传到 radio
    document.body.innerHTML = `
      <span id="q">Are you legally authorized to work in the United States?</span>
      <fieldset role="radiogroup" aria-labelledby="q">
        <div role="radio" aria-checked="false"><label><input type="radio" name="a" value="true" aria-hidden="true"><span>YES</span></label></div>
        <div role="radio" aria-checked="false"><label><input type="radio" name="a" value="false" aria-hidden="true"><span>NO</span></label></div>
      </fieldset>`;
    const radios = Array.from(document.querySelectorAll<HTMLElement>('[role=radio]'));
    const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input'));
    for (const input of inputs) {
      input.addEventListener('change', () => {
        radios.forEach((r, i) => r.setAttribute('aria-checked', String(inputs[i]?.checked)));
      });
    }
    const field: FieldDescriptor = {
      el: document.querySelector('fieldset') as HTMLElement,
      label: 'Are you legally authorized to work in the United States?',
      kind: 'radio',
      required: true,
      options: ['YES', 'NO'],
      buttons: radios,
    };
    const result = await fillField(field, testProfile(), { timeout: 200 });
    expect(result).toMatchObject({ status: 'filled', value: 'YES' });
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(inputs.map((i) => i.checked)).toEqual([true, false]);
  });
});
