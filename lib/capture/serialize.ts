// 把申请页现在的样子存成一份 HTML（和 scripts/save-page.js 存的一样能拿去做 fixture），再算一个“样子”的指纹去重。
// 只读：不点、不填、不发到别处（存进扩展自己的 IndexedDB 由 background 做）。

/** 本扩展的浮层：存页面时去掉，算指纹时不看 */
const OVERLAY_HOST = 'apply-autofill';

/**
 * 页面现在的 HTML：去掉 <script>（ld+json 留着，里面有公司名）、<noscript> 和本扩展的浮层。
 * 输入框里现在的值写进属性：cloneNode 只带属性，React 设的 value、勾上的框、选中的项都在属性外面。
 * 密码框的值永远不存
 */
export function serializePage(doc: Document, savedAt: Date = new Date()): string {
  const source = doc.documentElement;
  const root = source.cloneNode(true) as HTMLElement;
  const live = source.querySelectorAll('input, textarea, select');
  const copies = root.querySelectorAll('input, textarea, select');
  // 克隆出来的树和原来的一模一样，两边按同样的顺序找到的是同一批控件
  live.forEach((el, i) => {
    const copy = copies[i];
    if (copy) copyLiveValue(el, copy);
  });
  root.querySelectorAll(`script:not([type="application/ld+json"]), noscript, ${OVERLAY_HOST}`).forEach((el) => el.remove());
  const date = savedAt.toISOString().slice(0, 10);
  // 和 save-page.js 一样的开头一行，scripts/scrub-fixture.ts 认得
  const header = `<!-- fixture source: ${safeComment(doc.location.href)} | captured ${date} | scripts removed -->`;
  return `<!doctype html>\n${header}\n${root.outerHTML}\n`;
}

function copyLiveValue(el: Element, copy: Element): void {
  const view = el.ownerDocument.defaultView;
  if (!view) return;
  if (el instanceof view.HTMLInputElement) {
    if (el.type === 'password') {
      copy.removeAttribute('value');
    } else if (el.type === 'checkbox' || el.type === 'radio') {
      copy.toggleAttribute('checked', el.checked);
    } else if (el.type !== 'file') {
      copy.setAttribute('value', el.value);
    }
  } else if (el instanceof view.HTMLTextAreaElement) {
    copy.textContent = el.value;
  } else if (el instanceof view.HTMLSelectElement) {
    const options = copy.querySelectorAll('option');
    [...el.options].forEach((option, i) => options[i]?.toggleAttribute('selected', option.selected));
  }
}

/** 网址里出现 "--" 会提前结束注释 */
function safeComment(text: string): string {
  return text.replaceAll('--', '%2D%2D');
}

// ---------- 指纹 ----------

/** 算指纹时看的东西：控件和它们现在的值、展开着的列表里的选项。class、style、随机 id 变了不算变 */
const CONTROLS = 'input, textarea, select, button, [role="combobox"], [role="option"], [role="checkbox"], [role="radio"], [aria-expanded]';

/**
 * 页面“样子”的指纹：控件的种类、名字、现在的值、勾没勾、展开没展开，加上 parts（哪一步、为什么存）。
 * 两次一样就是同一个样子，不用再存一份
 */
export function pageFingerprint(doc: Document, parts: readonly string[]): string {
  const lines = [...parts];
  for (const el of doc.querySelectorAll(CONTROLS)) {
    if (el.closest(OVERLAY_HOST)) continue;
    lines.push(describe(el));
  }
  return hashText(lines.join('\n'));
}

function describe(el: Element): string {
  const view = el.ownerDocument.defaultView;
  const attr = (name: string) => el.getAttribute(name) ?? '';
  const parts = [el.localName, attr('type'), attr('name'), attr('role'), attr('aria-expanded'), attr('aria-checked'), attr('aria-selected')];
  if (view && el instanceof view.HTMLInputElement) {
    parts.push(el.type === 'password' ? '' : el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : el.value);
  } else if (view && (el instanceof view.HTMLTextAreaElement || el instanceof view.HTMLSelectElement)) {
    parts.push(el.value);
  } else {
    // 按钮、选项：上面的字就是它现在的值（Workday 的下拉按钮显示选中的那项）
    parts.push((el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120));
  }
  return parts.join('|');
}

/** cyrb53：不是加密用的，只用来去重（几百份里撞上的机会可以不管） */
export function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
