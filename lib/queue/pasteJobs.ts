// 从剪贴板导入岗位：我在 Duet 里复制每天的职位推送，在 side panel 或岗位页上粘贴。认三种内容：
// - 岗位 JSON（和导入文件同一个格式，可以包在 ```json 里）
// - 网页格式（text/html）：从 Duet 的聊天里选中复制的，岗位名是链接
// - Markdown：“复制”按钮给的，1. [公司 · 职位](链接)【投 Version A】地点，薪资……
// 一条岗位 = 列表里的一项（或以链接开头的一段），链接文字是“公司 · 职位”。拿不准的单独报出来，不猜。
// 复制来的 HTML 只解析成文字和链接（DOMParser 的文档不跑脚本、不加载图片），不放进页面。

import { parseJobsFile, toQueueItem, type ParsedJobs } from './importJobs';

export type Pasted = { html?: string; text?: string };

const NOTHING_FOUND = 'no jobs found in what you copied. Copy the whole message, with its links';
const MAX_NOTES = 2000;

/** Duet 写的“投 Version A / B” → 简历 id（PLAN「简历」）。没有这个 id 的简历时，Fill 照常按标题挑 */
const RESUME_BY_VERSION: Record<string, string> = { A: 'resume-swe', B: 'resume-robotics' };

export function parsePastedJobs({ html = '', text = '' }: Pasted, now: number = Date.now()): ParsedJobs {
  const json = jsonJobs(text);
  if (json !== undefined) return parseJobsFile(json, now);
  // 网页格式里有真的链接就用它；没有（比如复制的是 Markdown 源码）再按 Markdown 读
  for (const lines of [html ? htmlLines(html) : [], markdownLines(text)]) {
    const result = readJobs(lines, now);
    if (result.jobs.length > 0 || result.errors.length > 0) return result;
  }
  return { jobs: [], errors: [{ index: -1, message: NOTHING_FOUND }] };
}

/** 整段是 JSON 数组，或者里面有一块 ```json：返回那一段。Markdown 链接也以 [ 开头，所以要看后面跟的是不是 { */
function jsonJobs(text: string): string | undefined {
  const fenced = /```(?:json)?\s*(\[\s*\{[\s\S]*?\])\s*```/i.exec(text)?.[1];
  if (fenced) return fenced;
  return /^\s*\[\s*\{/.test(text) ? text : undefined;
}

type Part = { text: string; href?: string };

/** start：列表最外层的一项从这里开始；detail：属于上一项（续行、里层的列表）；都不是 = 列表外面的文字 */
type Line = { parts: Part[]; start: boolean; detail: boolean };

const lineText = (line: Line) => line.parts.map((p) => p.text).join('');

const BLOCKS = new Set(['P', 'DIV', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'SECTION', 'ARTICLE', 'TABLE', 'TR', 'PRE', 'HR']);
const IGNORED = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'TITLE']);

function htmlLines(html: string): Line[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lines: Line[] = [];
  let line: Line = { parts: [], start: false, detail: false };
  let listDepth = 0;
  let itemDepth = 0;

  const newLine = () => {
    // 这一行还是空的（<li><p> 的 <p>）：接着用，“一项从这里开始”的记号不能丢
    if (lineText(line).trim() === '') line.parts = [];
    else {
      lines.push(line);
      line = { parts: [], start: false, detail: itemDepth > 0 };
    }
  };

  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      line.parts.push({ text: (node.textContent ?? '').replace(/\s+/g, ' ') });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (IGNORED.has(el.tagName)) return;
    if (el.tagName === 'BR') return newLine();
    const href = el.tagName === 'A' ? el.getAttribute('href') : null;
    if (href) {
      line.parts.push({ text: (el.textContent ?? '').replace(/\s+/g, ' '), href });
      return;
    }
    const block = BLOCKS.has(el.tagName);
    const list = el.tagName === 'UL' || el.tagName === 'OL';
    const item = el.tagName === 'LI';
    if (block) newLine();
    if (list) listDepth++;
    if (item) {
      itemDepth++;
      const outer = listDepth <= 1;
      line.start = outer;
      line.detail = !outer;
    }
    for (const child of el.childNodes) walk(child);
    if (block) newLine();
    if (list) listDepth--;
    if (item) {
      itemDepth--;
      line.start = false;
      line.detail = itemDepth > 0;
    }
  };
  walk(doc.body);
  newLine();
  return lines;
}

// 链接文字里可以有一层方括号和转义，网址里可以有一层圆括号
const MD_LINK = /\[((?:\\.|[^[\]\\]|\[[^[\]]*\])+)\]\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\))+)>?(?:\s+"[^"]*")?\s*\)/g;
const MD_LINE = /^(\s*)((?:\d+[.)、]|[-*+•])\s+)?(.*)$/;

const plainMarkdown = (text: string) => text.replace(/\*\*|__/g, '').replace(/\\([\\`*_{}[\]()#+\-.!|~])/g, '$1');

function markdownLines(text: string): Line[] {
  const lines: Line[] = [];
  let inItem = false; // 上一行属于某一项
  let blank = true; // 上一行是空行
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '') {
      blank = true;
      continue;
    }
    const [, indent = '', marker, rest = ''] = MD_LINE.exec(raw) ?? [];
    const parts: Part[] = [];
    let end = 0;
    for (const match of rest.matchAll(MD_LINK)) {
      parts.push({ text: plainMarkdown(rest.slice(end, match.index)) });
      parts.push({ text: plainMarkdown(match[1] ?? ''), href: match[2] ?? '' });
      end = match.index + match[0].length;
    }
    parts.push({ text: plainMarkdown(rest.slice(end)) });

    const indented = indent.length >= 2;
    const start: boolean = marker !== undefined && !(indented && inItem);
    // 没有记号的行：缩进着的、或者紧跟在上一行后面的，是上一项的续行；以链接开头的自己是一条
    const detail: boolean = !start && inItem && (indented || !blank) && (indented || !leadingLink(parts));
    lines.push({ parts, start, detail });
    inItem = start || detail || leadingLink(parts);
    blank = false;
  }
  return lines;
}

const isLink = (part: Part | undefined) => part?.href !== undefined;
const leadingLink = (parts: readonly Part[]) => isLink(parts.find((p) => p.text.trim() !== ''));

/** “公司 · 职位”，按第一个间隔点分。别的分隔符（- 、|）分不清谁前谁后，不认 */
function splitName(text: string): { company: string; title: string } | undefined {
  const match = /^\s*([^·•・]+?)\s*[·•・]\s*(.+?)\s*$/.exec(text);
  return match?.[1] && match[2] ? { company: match[1], title: match[2] } : undefined;
}

type Found = { link: Part; name: { company: string; title: string }; details: string[] } | { error: string };

function readJobs(lines: readonly Line[], now: number): ParsedJobs {
  const found: Found[] = [];
  let current: { details: string[] } | undefined;
  for (const line of lines) {
    if (line.detail) {
      current?.details.push(lineText(line));
      continue;
    }
    current = undefined;
    const at = line.parts.findIndex((p) => isLink(p) && splitName(p.text));
    const link = line.parts[at];
    const name = link && splitName(link.text);
    if (name && (line.start || leadingLink(line.parts))) {
      const around = line.parts.filter((_, i) => i !== at).map((p) => p.text);
      const job = { link, name, details: [around.join('')] };
      found.push(job);
      current = job;
    } else if (line.start) {
      const text = lineText(line).trim();
      const other = line.parts.find(isLink);
      if (other) found.push({ error: `could not tell the company from the title: "${short(other.text)}"` });
      else if (splitName(text)) found.push({ error: `no link: "${short(text)}"` });
    }
  }

  const result: ParsedJobs = { jobs: [], errors: [] };
  found.forEach((item, index) => {
    if ('error' in item) {
      result.errors.push({ index, message: item.error });
      return;
    }
    const parsed = toQueueItem({ url: item.link.href, ...item.name, ...readDetails(item.details) }, now + index);
    if (typeof parsed === 'string') result.errors.push({ index, message: parsed });
    else result.jobs.push(parsed);
  });
  return result;
}

const short = (text: string) => {
  const trimmed = text.trim();
  return trimmed.length > 80 ? `${trimmed.slice(0, 80)}…` : trimmed;
};

/** 链接后面的说明：【投 Version A】→ 简历，紧跟着的第一小段 → 地点（像地点才要），整段留作备注 */
function readDetails(details: readonly string[]): { resume?: string; location?: string; notes?: string } {
  const all = details
    .map((d) => d.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  const tag = /【([^】]*)】/.exec(all);
  const versions = new Set([...(tag?.[1] ?? '').matchAll(/(?:version|版本)\s*([a-z])(?![a-z])/gi)].map((m) => (m[1] ?? '').toUpperCase()));
  const [version] = versions;
  const resume = versions.size === 1 && version ? RESUME_BY_VERSION[version] : undefined;
  // 认出了简历，标签本身就不用留在备注里
  const notes = (tag && resume ? all.replace(tag[0], '') : all).replace(/^[\s:：,，、–—-]+/, '').trim();
  const location = tag ? readLocation(all.slice(tag.index + tag[0].length)) : undefined;
  return {
    ...(resume ? { resume } : {}),
    ...(location ? { location } : {}),
    ...(notes ? { notes: notes.slice(0, MAX_NOTES) } : {}),
  };
}

/** “San Diego，$77K–116K，……” → San Diego。有数字、太长、中文太多的不像地点，不要 */
function readLocation(text: string): string | undefined {
  const match = /^\s*([^，。；;\n]{2,60})[，。；;\n]/.exec(text);
  const place = match?.[1]?.replace(/\s*到岗$/, '').trim();
  if (!place || /[\d$]/.test(place) || !/^(?:[A-Z]|远程|湾区)/.test(place)) return undefined;
  return (place.match(/[\u4e00-\u9fff]/g)?.length ?? 0) <= 4 ? place : undefined;
}
