// fixtures/workday/ 里没有 Workday 页面自己的脚本：测试里装几个假的，模仿点了以后页面的样子。
// 都挂在 document 上（事件委托），Add 复制出来的新块里的控件也管用。

const SECTION = '[role="group"][aria-labelledby$="-section"]';
const BLOCK = '[role="group"][aria-labelledby$="-panel"]';

/**
 * 下拉框：点按钮在 body 下画出 role=listbox（选项是 optionsFor 给的），点选项把按钮上的字和 value 换掉、收起列表；
 * 按 Esc 收起
 */
export function fakeListboxes(doc: Document, optionsFor: (button: HTMLButtonElement) => string[]): void {
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') for (const list of doc.querySelectorAll('body > ul[role=listbox]')) list.remove();
  });
  doc.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[aria-haspopup="listbox"]') : null;
    if (!button) return;
    const list = doc.createElement('ul');
    list.setAttribute('role', 'listbox');
    for (const text of optionsFor(button)) {
      const li = doc.createElement('li');
      li.setAttribute('role', 'option');
      li.textContent = text;
      li.addEventListener('click', () => {
        button.textContent = text;
        button.value = 'id-of-' + text;
        list.remove();
      });
      list.append(li);
    }
    doc.body.append(list);
  });
}

/** 一块的标题文字（"Work Experience 1"） */
const headingOf = (group: Element) =>
  group.ownerDocument.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent?.trim() ?? '';

/**
 * Add / Add Another：在这一类最后面加一块空的。照 template（还没填过的 My Experience 页面）里同一类的第一块复制，
 * 改序号和 id，值清空。勾上 I currently work here 时，像 Workday 那样拿掉这一块的 To。返回点了几次 Add
 */
export function fakeAddButtons(doc: Document, template: Document): { clicks: () => number } {
  let clicks = 0;
  let nextId = 100;
  doc.addEventListener('click', (event) => {
    const add = event.target instanceof Element ? event.target.closest('[data-automation-id="add-button"]') : null;
    const section = add?.closest(SECTION);
    if (!add || !section) return;
    clicks++;
    const name = headingOf(section);
    const source = Array.from(template.querySelectorAll(SECTION)).find((s) => headingOf(s) === name)?.querySelector(BLOCK);
    if (!source) return; // 证书这些：不管
    const blocks = section.querySelectorAll(BLOCK);
    const n = blocks.length + 1;
    const copy = doc.importNode(source, true);
    const oldHeading = source.getAttribute('aria-labelledby') ?? '';
    const headingId = oldHeading.replace(/\d+-panel$/, `${n}-panel`);
    copy.setAttribute('aria-labelledby', headingId);
    const heading = copy.querySelector(`[id="${oldHeading}"]`);
    if (heading) {
      heading.id = headingId;
      heading.textContent = (heading.textContent ?? '').replace(/\d+$/, String(n));
    }
    const id = nextId++;
    const renumber = (value: string) => value.replace(/^([A-Za-z]+)-\d+--/, `$1-${id}--`);
    for (const el of copy.querySelectorAll('[id]')) el.id = renumber(el.id);
    for (const el of copy.querySelectorAll('[for]')) el.setAttribute('for', renumber(el.getAttribute('for') ?? ''));
    const last = blocks[blocks.length - 1];
    if (last) last.after(copy);
    else add.before(copy);
  });
  doc.addEventListener('change', (event) => {
    const box = event.target;
    if (box instanceof HTMLInputElement && box.name === 'currentlyWorkHere' && box.checked) {
      box.closest(BLOCK)?.querySelector('[data-automation-id="formField-endDate"]')?.remove();
    }
  });
  return { clicks: () => clicks };
}
