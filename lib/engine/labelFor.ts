// 字段的题目文字。字段匹配全靠它，所以按无障碍名称的计算顺序取：
// aria-labelledby → aria-label → <label for> → 包着它的 <label> → fieldset 的 <legend>
// → 前面最近的一段文字 → placeholder / title

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'INPUT', 'SELECT', 'TEXTAREA', 'OPTION', 'BUTTON']);
const CONTROLS = 'input:not([type=hidden]), select, textarea, [role=combobox], [role=listbox]';

/** 节点里给人看的文字：跳过 aria-hidden（Greenhouse 的必填星号就是 aria-hidden）、表单控件和脚本 */
export function visibleText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof Element)) return '';
  if (SKIP_TAGS.has(node.tagName) || node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('hidden')) {
    return '';
  }
  let text = '';
  for (const child of node.childNodes) text += visibleText(child);
  // 块级元素之间补一个空格，避免 "<p>a</p><p>b</p>" 粘成 "ab"
  return /^(P|DIV|LI|BR|H[1-6]|TR|TD|LABEL|LEGEND)$/.test(node.tagName) ? ` ${text} ` : text;
}

/** 压缩空白，去掉末尾的必填星号和冒号："First Name *" → "First Name"；Lever 的星号是 "✱" */
export function cleanLabel(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(\s*[*:✱])+$/, '')
    .trim();
}

function byIds(el: Element, attr: string): string {
  const ids = el.getAttribute(attr)?.split(/\s+/).filter(Boolean) ?? [];
  const doc = el.ownerDocument;
  return ids
    .map((id) => doc.getElementById(id))
    .filter((n): n is HTMLElement => n !== null)
    .map((n) => visibleText(n))
    .join(' ');
}

function labelsOf(el: Element): string {
  const labels = 'labels' in el ? (el as HTMLInputElement).labels : null;
  if (labels && labels.length > 0) return Array.from(labels, (l) => visibleText(l)).join(' ');
  if (el.id) {
    // el.labels 只认可标注的元素（input 等）；div 之类的自定义控件按 for 属性找
    const forLabel = Array.from(el.ownerDocument.getElementsByTagName('label')).find((l) => l.htmlFor === el.id);
    if (forLabel) return visibleText(forLabel);
  }
  const wrapping = el.closest('label');
  return wrapping ? visibleText(wrapping) : '';
}

/** 往上最多 4 层，找前面兄弟节点里的一段文字；兄弟节点里有别的控件就停，那段文字属于别的字段 */
function precedingText(el: Element): string {
  let node: Element | null = el;
  for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.matches(CONTROLS) || sib.querySelector(CONTROLS)) return '';
      const text = cleanLabel(visibleText(sib));
      if (text) return text.length <= 300 ? text : '';
    }
  }
  return '';
}

/** 单选 / 多选组的题目在 fieldset 自己的 legend 里 */
function legendOf(el: Element): string {
  if (!(el instanceof HTMLFieldSetElement)) return '';
  const legend = Array.from(el.children).find((child) => child instanceof HTMLLegendElement);
  return legend ? visibleText(legend) : '';
}

export function labelFor(el: Element): string {
  const candidates = [
    () => byIds(el, 'aria-labelledby'),
    () => el.getAttribute('aria-label') ?? '',
    () => labelsOf(el),
    () => legendOf(el),
    () => precedingText(el),
    () => el.getAttribute('placeholder') ?? '',
    () => el.getAttribute('title') ?? '',
  ];
  for (const candidate of candidates) {
    const text = cleanLabel(candidate());
    if (text) return text;
  }
  return '';
}
