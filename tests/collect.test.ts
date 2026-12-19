// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { autocompleteToken, collectFields, descriptionFor, isHiddenField } from '@/lib/adapters/collect';

function form(html: string): HTMLFormElement {
  document.body.innerHTML = `<form>${html}</form>`;
  const el = document.querySelector('form');
  if (!el) throw new Error('no form');
  return el;
}

const byLabel = (root: Element) => Object.fromEntries(collectFields(root).map((f) => [f.label, f]));

describe('isHiddenField', () => {
  afterEach(() => vi.restoreAllMocks());

  it('skips fields hidden from everyone', () => {
    form(`
      <div hidden><input id="a"></div>
      <div inert><input id="b"></div>
      <input id="honeypot" aria-hidden="true" tabindex="-1">
      <input id="c">`);
    const hidden = (id: string) => isHiddenField(document.getElementById(id) as Element);
    expect([hidden('a'), hidden('b'), hidden('honeypot'), hidden('c')]).toEqual([true, true, true, false]);
  });

  it('asks checkVisibility (with visibility:hidden) where the browser has it', () => {
    form('<div style="display: none"><input id="a"></div><input id="b">');
    // jsdom 没有 checkVisibility，也不做布局；按 Chrome 的行为模拟
    const check = vi.fn(function (this: Element) {
      return !this.closest('[style*="display: none"]');
    });
    Object.defineProperty(Element.prototype, 'checkVisibility', { value: check, configurable: true });
    try {
      expect(isHiddenField(document.getElementById('a') as Element)).toBe(true);
      expect(isHiddenField(document.getElementById('b') as Element)).toBe(false);
      expect(check).toHaveBeenCalledWith({ visibilityProperty: true });
    } finally {
      Reflect.deleteProperty(Element.prototype, 'checkVisibility');
    }
  });

  it('a Select2 select is aria-hidden itself; its drawn widget decides', () => {
    form(`
      <select id="a" class="select2-hidden-accessible" aria-hidden="true"><option>x</option></select>
      <span class="select2 select2-container"><span role="combobox" tabindex="0"></span></span>
      <select id="b" class="select2-hidden-accessible" aria-hidden="true"><option>x</option></select>
      <span class="select2 select2-container" hidden></span>
      <select id="c" class="select2-hidden-accessible" aria-hidden="true"><option>x</option></select>
      <select id="d" aria-hidden="true"><option>x</option></select>
      <span class="select2-container"></span>`);
    const hidden = (id: string) => isHiddenField(document.getElementById(id) as Element);
    // c：后面紧跟的不是 Select2 的控件；d：没有 select2-hidden-accessible，是普通的隐藏 select
    expect([hidden('a'), hidden('b'), hidden('c'), hidden('d')]).toEqual([false, true, true, true]);
  });

  it('keeps a visually-hidden file input (screen readers still reach it)', () => {
    form('<input id="f" type="file" class="visually-hidden" style="position:absolute;clip:rect(0 0 0 0)">');
    expect(isHiddenField(document.getElementById('f') as Element)).toBe(false);
  });
});

describe('descriptionFor', () => {
  it('reads aria-describedby, skipping error messages and placeholders', () => {
    form(`
      <input id="q" aria-describedby="react-select-q-placeholder q-description q-error missing" aria-errormessage="q-error">
      <div id="react-select-q-placeholder">Select...</div>
      <div id="q-description"><p>As shown on your</p><p>government ID.</p></div>
      <div id="q-error">This field is required</div>`);
    expect(descriptionFor(document.getElementById('q') as Element)).toBe('As shown on your government ID.');
  });

  it('adds aria-description, and gives undefined when there is nothing', () => {
    form('<input id="a" aria-description="Use your legal name"><input id="b" aria-describedby="b-error">');
    expect(descriptionFor(document.getElementById('a') as Element)).toBe('Use your legal name');
    expect(descriptionFor(document.getElementById('b') as Element)).toBeUndefined();
  });
});

describe('autocompleteToken', () => {
  it.each([
    ['given-name', 'given-name'],
    ['section-apply shipping email', 'email'],
    ['work tel webauthn', 'tel'],
    ['Family-Name', 'family-name'],
    ['off', undefined],
    ['on', undefined],
    ['', undefined],
  ])('%s → %s', (value, token) => {
    form(`<input id="a" autocomplete="${value}">`);
    expect(autocompleteToken(document.getElementById('a') as Element)).toBe(token);
  });
});

describe('collectFields', () => {
  it('reads kind, label, required and autocomplete of ordinary fields', () => {
    const fields = byLabel(
      form(`
        <label for="fn">First Name<span aria-hidden="true">*</span></label>
        <input id="fn" aria-required="true" autocomplete="given-name">
        <label for="why">Why us?</label><textarea id="why" required></textarea>
        <label for="start">Start date</label><input id="start" type="month">
        <label for="yr">Graduation year</label><input id="yr" type="number">
        <label for="deg">Degree</label>
        <select id="deg"><option>Select...</option><option>Bachelor's</option><option>Master's</option></select>
        <label for="langs">Languages</label><select id="langs" multiple><option>English</option></select>`),
    );
    expect(fields['First Name']).toMatchObject({ kind: 'text', required: true, autocomplete: 'given-name' });
    expect(fields['Why us?']).toMatchObject({ kind: 'textarea', required: true });
    expect(fields['Start date']).toMatchObject({ kind: 'date', required: false });
    expect(fields['Graduation year']?.kind).toBe('text');
    expect(fields.Degree).toMatchObject({ kind: 'select', options: ['Select...', "Bachelor's", "Master's"] });
    expect(fields.Degree?.multiple).toBeUndefined();
    expect(fields.Languages?.multiple).toBe(true);
  });

  it('skips buttons, hidden inputs, disabled fields and honeypots', () => {
    const fields = collectFields(
      form(`
        <input type="hidden" name="token"><input type="submit" value="Go"><button>Submit</button>
        <label for="d">Disabled</label><input id="d" disabled>
        <input aria-hidden="true" tabindex="-1" required>
        <label for="ok">Kept</label><input id="ok">`),
    );
    expect(fields.map((f) => f.label)).toEqual(['Kept']);
  });

  it('turns a fieldset of checkboxes into one multi-select question', () => {
    const [field, ...rest] = collectFields(
      form(`
        <fieldset aria-required="true">
          <legend>Which apply to you? <span>*</span></legend>
          <input type="checkbox" id="c1" name="q[]"><label for="c1">U.S. citizen</label>
          <input type="checkbox" id="c2" name="q[]"><label for="c2">None of these</label>
        </fieldset>`),
    );
    expect(rest).toEqual([]);
    expect(field).toMatchObject({
      label: 'Which apply to you?',
      kind: 'checkbox',
      multiple: true,
      required: true,
      options: ['U.S. citizen', 'None of these'],
    });
    expect(field?.el.tagName).toBe('FIELDSET');
    expect(field?.inputs?.map((i) => i.id)).toEqual(['c1', 'c2']);
  });

  it('groups radios by name, labelled by the radiogroup', () => {
    const [field, ...rest] = collectFields(
      form(`
        <p id="rg-label">Are you willing to relocate?</p>
        <div role="radiogroup" aria-labelledby="rg-label">
          <label><input type="radio" name="reloc" value="y"> Yes</label>
          <label><input type="radio" name="reloc" value="n" required> No</label>
        </div>`),
    );
    expect(rest).toEqual([]);
    expect(field).toMatchObject({ label: 'Are you willing to relocate?', kind: 'radio', required: true, options: ['Yes', 'No'] });
    expect(field?.multiple).toBeUndefined();
  });

  it('a lone checkbox is its own question', () => {
    const [field] = collectFields(
      form('<input type="checkbox" id="ok" name="consent" required><label for="ok">I agree to the terms</label>'),
    );
    expect(field).toMatchObject({ label: 'I agree to the terms', kind: 'checkbox', required: true });
    expect(field?.options).toBeUndefined();
  });

  it('a file input is required when its upload group is', () => {
    const [field] = collectFields(
      form(`
        <div role="group" aria-labelledby="up" aria-required="true">
          <div id="up">Resume/CV</div>
          <label for="resume">Attach</label><input id="resume" type="file">
        </div>`),
      { label: (el) => (el.id === 'resume' ? 'Resume/CV' : undefined) },
    );
    expect(field).toMatchObject({ label: 'Resume/CV', kind: 'file', required: true });
  });

  it('applies the hooks: skip, description fallback, profile key', () => {
    const fields = collectFields(
      form(`
        <label for="a">Email</label><input id="a">
        <label for="search">Search</label><input id="search">
        <label for="b">Website</label><input id="b"><div id="b-help">Your portfolio</div>`),
      {
        skip: (el) => el.id === 'search',
        description: (el) => document.getElementById(`${el.id}-help`)?.textContent ?? undefined,
        profileKey: (el) => (el.id === 'a' ? 'personal.email' : undefined),
      },
    );
    expect(fields.map((f) => f.label)).toEqual(['Email', 'Website']);
    expect(fields[0]?.profileKey).toBe('personal.email');
    expect(fields[1]).toMatchObject({ description: 'Your portfolio' });
    expect(fields[1]?.profileKey).toBeUndefined();
  });

  it('applies the hooks: group container for radios without a fieldset, required from a visual marker', () => {
    const fields = collectFields(
      form(`
        <li class="q"><div class="label">Authorized? <span class="req">✱</span></div>
          <ul><li><label><input type="radio" name="auth" value="Yes">Yes</label></li>
              <li><label><input type="radio" name="auth" value="No">No</label></li></ul></li>
        <li class="q"><div class="label">Languages</div>
          <ul><li><label><input type="checkbox" name="lang" value="en">English</label></li>
              <li><label><input type="checkbox" name="lang" value="es">Spanish</label></li></ul></li>
        <li class="q"><div class="label">Resume <span class="req">✱</span></div><input type="file" name="resume"></li>`),
      {
        label: (el) => el.closest('.q')?.querySelector('.label')?.textContent ?? undefined,
        group: (input) => input.closest('.q'),
        required: (el) => Boolean(el.closest('.q')?.querySelector('.req')),
      },
    );
    expect(fields.map((f) => [f.label, f.kind, f.required, f.el.className])).toEqual([
      ['Authorized?', 'radio', true, 'q'],
      ['Languages', 'checkbox', false, 'q'],
      ['Resume', 'file', true, ''],
    ]);
    expect(fields[0]?.options).toEqual(['Yes', 'No']);
  });

  it('collects a Select2 select with its options', () => {
    const [field] = collectFields(
      form(`<label for="u">University</label>
        <select id="u" class="select2-hidden-accessible" aria-hidden="true" required>
          <option value="">Select a university</option><option>Stanford University</option></select>
        <span class="select2 select2-container"><span role="combobox" tabindex="0"></span></span>`),
    );
    expect(field).toMatchObject({ label: 'University', kind: 'select', required: true });
    expect(field?.options).toEqual(['Select a university', 'Stanford University']);
  });

  it('drops a description that only repeats the label', () => {
    const [field] = collectFields(form('<input id="a" aria-label="Phone" aria-describedby="d"><div id="d">Phone</div>'));
    expect(field?.description).toBeUndefined();
  });
});
