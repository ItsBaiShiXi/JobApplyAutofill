// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanLabel, labelFor } from '@/lib/engine/labelFor';

function dom(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

const el = (doc: Document, selector: string): Element => {
  const found = doc.querySelector(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
};

describe('cleanLabel', () => {
  it('collapses whitespace and strips trailing required markers', () => {
    expect(cleanLabel('  First\n  Name *  ')).toBe('First Name');
    expect(cleanLabel('Email:*')).toBe('Email');
    expect(cleanLabel('Phone: * ')).toBe('Phone');
    expect(cleanLabel('Why *us*?')).toBe('Why *us*?');
    expect(cleanLabel('Full name✱')).toBe('Full name');
    expect(cleanLabel('Resume/CV ✱ ')).toBe('Resume/CV');
  });
});

describe('labelFor', () => {
  it('prefers aria-labelledby, skipping aria-hidden asterisks', () => {
    const doc = dom(`
      <label id="q-label" for="q">Do you require sponsorship?<span aria-hidden="true">*</span></label>
      <input id="q" role="combobox" aria-labelledby="q-label" aria-label="ignored">`);
    expect(labelFor(el(doc, '#q'))).toBe('Do you require sponsorship?');
  });

  it('joins several aria-labelledby ids', () => {
    const doc = dom(`<span id="a">Start</span><span id="b">date</span><input id="x" aria-labelledby="a b">`);
    expect(labelFor(el(doc, '#x'))).toBe('Start date');
  });

  it('falls back to aria-label, then <label for>, then a wrapping label', () => {
    const doc = dom(`
      <input id="a" aria-label="LinkedIn Profile">
      <label for="b">Website <span class="required">*</span></label><input id="b">
      <label>Portfolio URL <input id="c"></label>`);
    expect(labelFor(el(doc, '#a'))).toBe('LinkedIn Profile');
    expect(labelFor(el(doc, '#b'))).toBe('Website');
    expect(labelFor(el(doc, '#c'))).toBe('Portfolio URL');
  });

  it('does not take option texts of a select wrapped in its label', () => {
    const doc = dom(`<label>Degree <select id="d"><option>Bachelor's</option><option>Master's</option></select></label>`);
    expect(labelFor(el(doc, '#d'))).toBe('Degree');
  });

  it("names a fieldset by its own legend, not a nested group's", () => {
    const doc = dom(`
      <fieldset id="outer"><legend>Which apply? <span class="required">*</span></legend>
        <fieldset id="inner"><legend>Nested</legend></fieldset>
      </fieldset>`);
    expect(labelFor(el(doc, '#outer'))).toBe('Which apply?');
    expect(labelFor(el(doc, '#inner'))).toBe('Nested');
    const bare = dom('<fieldset id="bare"><div><legend>Not a direct child</legend></div></fieldset>');
    expect(labelFor(el(bare, '#bare'))).toBe('');
  });

  it('uses the nearest preceding text when there is no label', () => {
    const doc = dom(`
      <div><div class="q">How did you hear about us?</div><div><input id="h"></div></div>`);
    expect(labelFor(el(doc, '#h'))).toBe('How did you hear about us?');
  });

  it("does not borrow another field's text", () => {
    const doc = dom(`
      <div><label>Email <input id="e"></label></div>
      <div><input id="orphan"></div>`);
    expect(labelFor(el(doc, '#orphan'))).toBe('');
  });

  it('uses placeholder as a last resort', () => {
    const doc = dom(`<input id="p" placeholder="City">`);
    expect(labelFor(el(doc, '#p'))).toBe('City');
  });
});

// 对照真实页面：每道题 labelFor 读出的文字要和 Greenhouse 公开 API 给的题目文字一致
type ApiQuestion = { label: string; required: boolean; fields: { name: string; type: string }[] };

describe.each(['anthropic', 'anduril', 'nuro-embed'])('labelFor on fixtures/greenhouse/%s', (name) => {
  const doc = dom(readFileSync(`fixtures/greenhouse/${name}.html`, 'utf8'));
  const api = JSON.parse(readFileSync(`fixtures/greenhouse/${name}.questions.json`, 'utf8')) as {
    questions: ApiQuestion[];
  };
  // 上传框的 label 是 "Attach" 按钮，由 adapter 单独处理；*_text 是点 "Enter manually" 才出现的
  const cases = api.questions.flatMap((q) =>
    q.fields
      .filter((f) => f.type !== 'input_file' && !f.name.endsWith('_text'))
      .map((f) => [f.name, cleanLabel(q.label)] as const),
  );

  it('has questions to check', () => {
    expect(cases.length).toBeGreaterThan(5);
  });

  it.each(cases)('#%s → "%s"', (id, label) => {
    const field = doc.getElementById(id);
    expect(field, `#${id} in the page`).not.toBeNull();
    expect(labelFor(field as Element)).toBe(label);
  });
});
