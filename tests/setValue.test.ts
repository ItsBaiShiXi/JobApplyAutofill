// @vitest-environment jsdom
// jsdom 里没有 React，也没有 DataTransfer：这里只测事件和原生 setter；
// React state 真的更新、react-select、文件上传在 tests/e2e/engine.spec.ts 里用真实浏览器测
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { setChecked } from '@/lib/engine/choice';
import { FillError } from '@/lib/engine/fillError';
import { chooseNativeOption, nativeSelectOptions } from '@/lib/engine/select';
import { setNativeValue, setText } from '@/lib/engine/setValue';
import { docToFile, uploadDoc } from '@/lib/engine/uploadFile';

beforeEach(() => {
  fakeBrowser.reset();
});
afterEach(() => {
  document.body.innerHTML = '';
});

function mount<E extends Element>(html: string, selector: string): E {
  document.body.innerHTML = html;
  const el = document.querySelector<E>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
}

function recordEvents(el: Element, types: string[]): string[] {
  const seen: string[] = [];
  for (const type of types) el.addEventListener(type, () => seen.push(type));
  return seen;
}

describe('setNativeValue', () => {
  it('writes through the prototype setter, bypassing a React-style value tracker on the element', () => {
    const input = mount<HTMLInputElement>('<input id="n">', '#n');
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    let trackerWrites = 0;
    // React 在元素实例上装的追踪器就是这样一个自有属性；走它的话 React 会认为值没变
    Object.defineProperty(input, 'value', {
      configurable: true,
      get() {
        return native?.get?.call(this) as string;
      },
      set(v: string) {
        trackerWrites++;
        native?.set?.call(this, v);
      },
    });
    setNativeValue(input, 'Ada');
    expect(input.value).toBe('Ada');
    expect(trackerWrites).toBe(0);
  });

  it('fires input, change and blur events', () => {
    const textarea = mount<HTMLTextAreaElement>('<textarea id="t"></textarea>', '#t');
    const seen = recordEvents(textarea, ['input', 'change', 'blur', 'focusout']);
    setNativeValue(textarea, 'Because…');
    expect(textarea.value).toBe('Because…');
    expect(seen).toEqual(['input', 'change', 'blur', 'focusout']);
  });

  it('can skip the blur (react-select search box)', () => {
    const input = mount<HTMLInputElement>('<input id="s">', '#s');
    const seen = recordEvents(input, ['input', 'change', 'blur', 'focusout']);
    setNativeValue(input, 'San', { blur: false });
    expect(seen).toEqual(['input', 'change']);
  });
});

describe('setText', () => {
  it('throws a FillError with the label when the value is rejected', () => {
    const input = mount<HTMLInputElement>('<label for="y">End date year</label><input id="y" type="number">', '#y');
    expect(() => setText(input, 'soon')).toThrow(FillError);
    expect(() => setText(input, 'soon')).toThrow(/End date year: value was not accepted/);
    setText(input, '2027');
    expect(input.value).toBe('2027');
  });

  it('accepts a phone number the page reformats, as long as the digits are the same', () => {
    // 像 Greenhouse 的 intl-tel-input：输入后把号码改成自己的格式
    const input = mount<HTMLInputElement>('<label for="p">Phone</label><input id="p" type="tel">', '#p');
    input.addEventListener('input', () => {
      input.value = input.value.replace(/^\+1 (\d{3}) (\d{3}) (\d{4})$/, '+1 $1-$2-$3');
    });
    expect(setText(input, '+1 415 555 0100')).toBe('+1 415-555-0100');
  });

  it('still rejects a phone number whose digits changed, and other rewritten text', () => {
    const input = mount<HTMLInputElement>('<label for="p">Phone</label><input id="p" type="tel">', '#p');
    input.addEventListener('input', () => {
      input.value = input.value.replace(/^\+1 /, ''); // 去掉了国家码：数字变了
    });
    expect(() => setText(input, '+1 415 555 0100')).toThrow(/value was not accepted/);

    const name = mount<HTMLInputElement>('<label for="n">Name</label><input id="n">', '#n');
    name.addEventListener('input', () => {
      name.value = name.value.toUpperCase();
    });
    expect(() => setText(name, 'Ada')).toThrow(/value was not accepted/);
  });

  // Workable 的 intl-tel-input（separateDialCode）：输入 "+1 415 555 0100" 后，区号挪到旁边的国家按钮上
  const separateDialCode = (dial: string) => {
    const input = mount<HTMLInputElement>(
      `<label for="p">Phone</label>
       <div class="iti"><button class="iti__selected-country"><span class="iti__selected-dial-code">${dial}</span></button>
       <input id="p" type="tel"></div>`,
      '#p',
    );
    input.addEventListener('input', () => {
      input.value = input.value.replace(/^\+1 (\d{3}) (\d{3}) (\d{4})$/, '$1-$2-$3');
    });
    return input;
  };

  it('accepts a phone number whose country code moved to the intl-tel-input country button', () => {
    expect(setText(separateDialCode('+1'), '+1 415 555 0100')).toBe('415-555-0100');
  });

  it('rejects it when the country button shows another country code, or none', () => {
    expect(() => setText(separateDialCode('+44'), '+1 415 555 0100')).toThrow(/value was not accepted/);
    expect(() => setText(separateDialCode(''), '+1 415 555 0100')).toThrow(/value was not accepted/);
  });
});

describe('native select', () => {
  const html = `<label for="d">Degree</label>
    <select id="d"><option value="">Select...</option><option value="bs">Bachelor's Degree</option>
    <option value="ms">Master's Degree</option></select>`;

  it('lists option texts', () => {
    expect(nativeSelectOptions(mount(html, '#d'))).toEqual(['Select...', "Bachelor's Degree", "Master's Degree"]);
  });

  it('selects the matching option and fires change', () => {
    const select = mount<HTMLSelectElement>(html, '#d');
    const seen = recordEvents(select, ['input', 'change']);
    expect(chooseNativeOption(select, ['Master'])).toBe("Master's Degree");
    expect(select.value).toBe('ms');
    expect(seen).toEqual(['input', 'change']);
  });

  it('throws instead of guessing', () => {
    const select = mount<HTMLSelectElement>(html, '#d');
    expect(() => chooseNativeOption(select, ['Degree'])).toThrow(/Degree: no single option matches/);
    expect(select.value).toBe('');
  });
});

describe('setChecked', () => {
  it('clicks a checkbox only when needed', () => {
    const box = mount<HTMLInputElement>('<input id="c" type="checkbox">', '#c');
    let clicks = 0;
    box.addEventListener('click', () => clicks++);
    setChecked(box, true);
    setChecked(box, true);
    expect(box.checked).toBe(true);
    expect(clicks).toBe(1);
    setChecked(box, false);
    expect(box.checked).toBe(false);
  });

  it('refuses to uncheck a radio button', () => {
    const radio = mount<HTMLInputElement>('<label><input id="r" type="radio" checked> Yes</label>', '#r');
    expect(() => setChecked(radio, false)).toThrow(/Yes: a radio button cannot be unchecked/);
  });
});

describe('docToFile / uploadDoc', () => {
  it('turns a stored doc back into a File', async () => {
    const file = docToFile({ base64: 'JVBERi0xLjQK', fileName: 'Ada_Resume.pdf', mime: 'application/pdf' });
    expect(file.name).toBe('Ada_Resume.pdf');
    expect(file.type).toBe('application/pdf');
    expect(await file.text()).toBe('%PDF-1.4\n');
  });

  it('reports a missing document with the field label', async () => {
    const input = mount<HTMLInputElement>('<label for="f">Resume/CV</label><input id="f" type="file">', '#f');
    await expect(uploadDoc(input, 'resume-swe')).rejects.toThrow(/Resume\/CV: document "resume-swe" not found/);
  });
});
