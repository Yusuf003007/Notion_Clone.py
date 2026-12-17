// Rich-text format: [[text, [[mark, value?], ...]], ...]
// b bold, i italic, _ underline, s strikethrough, c code, a connection,
// h color, m comment, p page mention (text "‣"), u person mention, d date mention (can take a reminder),
// e inline equation (text "⁍")
// This file: rich-text <-> DOM conversion, character offsets with cursor, small TeX->MathML and code highlighting.
import { pageName, personName } from './api.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function safeUrl(u) {
  const t = String(u || '').trim();
  if (/^(https?:|mailto:|tel:|#|\/)/i.test(t)) return t;
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(t)) return 'https://' + t;
  return '#';
}

const ATOMIC = new Set(['p', 'd', 'e', 'u']);
const isAtomic = m => (m || []).some(x => ATOMIC.has(x[0]));

export function writeDate(d) {
  if (!d) return '';
  const [rangeStart, lastItem] = String(d).split('/');
  const f = x => {
    const t = new Date(x.length <= 10 ? x + 'T00:00' : x);
    if (isNaN(t)) return x;
    const g = t.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
    return x.length > 10 ? g + ' ' + t.toTimeString().slice(0, 5) : g;
  };
  return lastItem ? `${f(rangeStart)} → ${f(lastItem)}` : f(rangeStart);
}

// rich-text -> HTML

// Date mention: time and reminder are shown next to it when present
export function dateMentionHtml(d) {
  const timeOfDay = d.start_time ? ' ' + d.start_time : '';
  const rule = d.reminder && typeof d.reminder === 'object';
  const an = new Date((d.start_date || '') + 'T' + (d.start_time || d.reminder?.time || '09:00'));
  const passed = rule && !isNaN(an) && an < new Date();
  const class_name = 'mention date' + (rule ? ' reminder' : '') + (passed ? ' gecti' : '');
  return `<span class="${class_name}" contenteditable="false" data-d="${esc(JSON.stringify(d))}"${rule ? ' title="Reminder"' : ''}>${rule ? '⏰ ' : ''}@${esc(writeDate(d.start_date))}${esc(timeOfDay)}</span>`;
}

export function rtHtml(rt) {
  if (!Array.isArray(rt)) return '';
  return rt.map(piece => {
    if (!Array.isArray(piece)) return '';
    const [t, m = []] = piece;
    const p = m.find(x => x[0] === 'p');
    if (p) {
      const s = pageName(p[1]);
      return `<span class="mention" contenteditable="false" data-p="${esc(p[1])}">${esc(s.icon || '📄')}<u>${esc(s.title)}</u></span>`;
    }
    const u = m.find(x => x[0] === 'u');
    if (u) return `<span class="mention person" contenteditable="false" data-u="${esc(u[1])}">@${esc(personName(u[1]))}</span>`;
    const d = m.find(x => x[0] === 'd');
    if (d) return dateMentionHtml(d[1] || {});
    const e = m.find(x => x[0] === 'e');
    if (e) return `<span class="ieq" contenteditable="false" data-e="${esc(e[1])}">${texMathml(e[1], false)}</span>`;
    let h = esc(t);
    for (const x of m) {
      switch (x[0]) {
        case 'b': h = `<b>${h}</b>`; break;
        case 'i': h = `<i>${h}</i>`; break;
        case '_': h = `<u>${h}</u>`; break;
        case 's': h = `<s>${h}</s>`; break;
        case 'c': h = `<code>${h}</code>`; break;
        case 'a': h = `<a href="${esc(safeUrl(x[1]))}" data-href="${esc(x[1])}">${h}</a>`; break;
        case 'h': h = `<span class="color-${esc(String(x[1]).replace(/[^a-z_]/g, ''))}">${h}</span>`; break;
        case 'm': h = `<span class="commented" data-m="${esc(x[1])}">${h}</span>`; break;
      }
    }
    return h;
  }).join('');
}

// DOM -> rich-text

const markOrder = ['b', 'i', '_', 's', 'c', 'a', 'h', 'm'];
function normalMark(m) {
  if (!m || !m.length) return null;
  return [...m].sort((a, b) => markOrder.indexOf(a[0]) - markOrder.indexOf(b[0]));
}
const same = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

export function rtNormal(rt) {
  const out = [];
  for (const piece of rt || []) {
    if (!Array.isArray(piece)) continue;
    const t = piece[0];
    const m = normalMark(piece[1]);
    if (!t) continue;
    const lastItem = out[out.length - 1];
    if (lastItem && !isAtomic(m) && !isAtomic(lastItem[1]) && same(lastItem[1], m)) lastItem[0] += t;
    else out.push(m ? [t, m] : [t]);
  }
  return out;
}

export function domRt(rootNode) {
  const out = [];
  function walk(node, m) {
    if (node.nodeType === 3) {
      const t = node.nodeValue.replace(/​/g, '');
      if (t) out.push(m.length ? [t, m] : [t]);
      return;
    }
    if (node.nodeType !== 1) return;
    const cl = node.classList;
    if (cl.contains('mention')) {
      if (node.dataset.p) out.push(['‣', [['p', node.dataset.p]]]);
      else if (node.dataset.u) out.push(['‣', [['u', node.dataset.u]]]);
      else if (node.dataset.d) { try { out.push(['‣', [['d', JSON.parse(node.dataset.d)]]]); } catch { } }
      return;
    }
    if (cl.contains('ieq')) { out.push(['⁍', [['e', node.dataset.e || '']]]); return; }
    if (node.nodeName === 'BR') return;
    let y = m;
    const add = x => { y = y.filter(z => z[0] !== x[0]).concat([x]); };
    const tag = node.nodeName;
    if (tag === 'B' || tag === 'STRONG') add(['b']);
    if (tag === 'I' || tag === 'EM') add(['i']);
    if (tag === 'U' && !node.parentNode.classList?.contains('mention')) add(['_']);
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') add(['s']);
    if (tag === 'CODE') add(['c']);
    if (tag === 'A' && (node.dataset.href || node.getAttribute('href'))) add(['a', node.dataset.href || node.getAttribute('href')]);
    if (tag === 'SPAN') {
      const r = [...cl].find(c => c.startsWith('color-'));
      if (r) add(['h', r.slice(5)]);
      if (node.dataset.m) add(['m', node.dataset.m]);
    }
    for (const c of node.childNodes) walk(c, y);
  }
  for (const c of rootNode.childNodes) walk(c, []);
  return rtNormal(out);
}

// rich-text operations (character offset)

export const rtText = rt => (rt || []).map(p => (Array.isArray(p) ? p[0] : '')).join('');
export const rtLength = rt => rtText(rt).length;

export function rtSlice(rt, a, b = Infinity) {
  const out = [];
  let n = 0;
  for (const [t, m] of rt || []) {
    const rangeStart = n, lastItem = n + t.length;
    n = lastItem;
    if (lastItem <= a || rangeStart >= b) continue;
    if (isAtomic(m)) { if (rangeStart >= a && lastItem <= b) out.push([t, m]); continue; }
    const piece = t.slice(Math.max(0, a - rangeStart), Math.min(t.length, b - rangeStart));
    if (piece) out.push(m ? [piece, m] : [piece]);
  }
  return out;
}

export const rtMerge = (...rtList) => rtNormal([].concat(...rtList.map(r => r || [])));

// Applies a mark to the range [a,b); if the whole range already has it, removes it (toggle).
export function rtFormat(rt, a, b, marker, force) {
  const middle = rtSlice(rt, a, b);
  const allExist = middle.length && middle.every(([, m]) => isAtomic(m) || (m || []).some(x => x[0] === marker[0] &&
    (marker.length < 2 || x[1] === marker[1])));
  const removeIt = force === undefined ? allExist : !force;
  const newItem = middle.map(([t, m]) => {
    if (isAtomic(m)) return [t, m];
    let mm = (m || []).filter(x => x[0] !== marker[0]);
    if (!removeIt && !(marker[0] === 'h' && marker[1] === 'default')) mm.push(marker);
    return mm.length ? [t, mm] : [t];
  });
  return rtMerge(rtSlice(rt, 0, a), newItem, rtSlice(rt, b));
}

export function rtHasMark(rt, a, b, keyName) {
  const middle = rtSlice(rt, a, b).filter(([, m]) => !isAtomic(m));
  return middle.length > 0 && middle.every(([, m]) => (m || []).some(x => x[0] === keyName));
}

// cursor <-> character offset

const atomicNode = n => n.nodeType === 1 && (n.classList.contains('mention') || n.classList.contains('ieq'));

function lengthOf(n) {
  if (n.nodeType === 3) return n.nodeValue.replace(/​/g, '').length;
  if (n.nodeType !== 1) return 0;
  if (atomicNode(n)) return 1;
  let t = 0;
  for (const c of n.childNodes) t += lengthOf(c);
  return t;
}

export function offsetVal(rootNode, holder, off) {
  let n = 0;
  let wasFound = false;
  (function walk(node) {
    if (wasFound) return;
    if (node === holder) {
      if (node.nodeType === 3) n += node.nodeValue.slice(0, off).replace(/​/g, '').length;
      else for (let i = 0; i < off && i < node.childNodes.length; i++) n += lengthOf(node.childNodes[i]);
      wasFound = true;
      return;
    }
    if (node.nodeType === 3) { n += lengthOf(node); return; }
    if (atomicNode(node)) { n += 1; if (node.contains(holder)) wasFound = true; return; }
    for (const c of node.childNodes) { walk(c); if (wasFound) return; }
  })(rootNode);
  return n;
}

export function selectionRange(rootNode) {
  const s = getSelection();
  if (!s.rangeCount) return null;
  const r = s.getRangeAt(0);
  if (!rootNode.contains(r.startContainer) || !rootNode.contains(r.endContainer)) return null;
  const a = offsetVal(rootNode, r.startContainer, r.startOffset);
  const b = offsetVal(rootNode, r.endContainer, r.endOffset);
  return { a: Math.min(a, b), b: Math.max(a, b), emptyFlag: r.collapsed };
}

export const getCaret = rootNode => { const s = selectionRange(rootNode); return s ? s.a : null; };

function findPoint(rootNode, target) {
  let n = 0;
  let outcome = null;
  (function walk(node) {
    if (outcome) return;
    if (node.nodeType === 3) {
      const L = lengthOf(node);
      if (n + L >= target) { outcome = { node, off: target - n }; return; }
      n += L;
      return;
    }
    if (node.nodeType !== 1) return;
    if (atomicNode(node)) {
      if (n + 1 <= target) { n += 1; if (n === target) outcome = { afterwards: node }; }
      return;
    }
    for (const c of node.childNodes) { walk(c); if (outcome) return; }
  })(rootNode);
  return outcome;
}

export function setCaret(rootNode, a, b = a) {
  const r = document.createRange();
  const placeMenu = (target, rangeStart) => {
    if (target <= 0) { rangeStart ? r.setStart(rootNode, 0) : r.setEnd(rootNode, 0); return; }
    const nk = findPoint(rootNode, target);
    if (!nk) { rangeStart ? r.setStart(rootNode, rootNode.childNodes.length) : r.setEnd(rootNode, rootNode.childNodes.length); return; }
    if (nk.afterwards) { rangeStart ? r.setStartAfter(nk.afterwards) : r.setEndAfter(nk.afterwards); return; }
    rangeStart ? r.setStart(nk.node, nk.off) : r.setEnd(nk.node, nk.off);
  };
  try {
    placeMenu(a, true);
    placeMenu(b, false);
  } catch { r.selectNodeContents(rootNode); r.collapse(false); }
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

export function caretBox() {
  const s = getSelection();
  if (!s.rangeCount) return null;
  const r = s.getRangeAt(0).cloneRange();
  let k = r.getClientRects()[0];
  if (!k) {
    const span = document.createElement('span');
    span.textContent = '​';
    r.insertNode(span);
    k = span.getBoundingClientRect();
    span.remove();
  }
  return k;
}

// Is the cursor on the first/last line? (Up/Down arrows move between blocks)
export function onFirstLine(rootNode) {
  const k = caretBox();
  if (!k) return true;
  const kk = rootNode.getBoundingClientRect();
  return k.top - kk.top < parseFloat(getComputedStyle(rootNode).lineHeight || 24) * 0.8;
}
export function onLastLine(rootNode) {
  const k = caretBox();
  if (!k) return true;
  const kk = rootNode.getBoundingClientRect();
  return kk.bottom - k.bottom < parseFloat(getComputedStyle(rootNode).lineHeight || 24) * 0.8;
}

// kucuk TeX -> MathML

const GREEK = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega'.split(' ');
const GREEK_LOWER = 'αβγδεζηθικλμνξπρστυφχψωΓΔΘΛΞΠΣΦΨΩ';
const SYMBOL = {
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠',
  approx: '≈', equiv: '≡', infty: '∞', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒',
  Leftrightarrow: '⇔', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', forall: '∀',
  exists: '∃', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', int: '∫', oint: '∮', ldots: '…', cdots: '⋯',
  land: '∧', lor: '∨', neg: '¬', angle: '∠', degree: '°', prime: '′', emptyset: '∅', propto: '∝',
  mapsto: '↦', leftrightarrow: '↔', Leftarrow: '⇐', implies: '⟹', iff: '⟺', uparrow: '↑', downarrow: '↓',
  ll: '≪', gg: '≫', sim: '∼', simeq: '≃', cong: '≅', perp: '⊥', parallel: '∥', mid: '|', setminus: '∖',
  supset: '⊃', supseteq: '⊇', iint: '∬', iiint: '∭', bigcup: '⋃', bigcap: '⋂', circ: '∘', bullet: '•',
  star: '⋆', ast: '∗', vdots: '⋮', ddots: '⋱', dots: '…', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ',
  varepsilon: 'ε', varphi: 'φ', vartheta: 'ϑ', langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋',
  lceil: '⌈', rceil: '⌉', '{': '{', '}': '}', '|': '‖', therefore: '∴', because: '∵', oplus: '⊕', otimes: '⊗',
  nexists: '∄', ni: '∋', top: '⊤', bot: '⊥', triangle: '△', square: '□', checkmark: '✓', dagger: '†',
};
// \mathbb, \mathcal, \mathbf: Chromium MathML Core does not support mathvariant, so Unicode math letters are used
const SPECIAL_LETTERS = {
  bb: { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' },
  cal: { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' },
};
const BASE_LETTERS = { bb: [0x1D538, 0x1D552, 0x1D7D8], cal: [0x1D49C, 0x1D4B6, null], bf: [0x1D400, 0x1D41A, 0x1D7CE] };
function convertLetter(text, kind) {
  return [...text].map(c => {
    if (SPECIAL_LETTERS[kind]?.[c]) return SPECIAL_LETTERS[kind][c];
    const [big, small, digit] = BASE_LETTERS[kind];
    if (c >= 'A' && c <= 'Z') return String.fromCodePoint(big + c.charCodeAt(0) - 65);
    if (c >= 'a' && c <= 'z' && small) return String.fromCodePoint(small + c.charCodeAt(0) - 97);
    if (c >= '0' && c <= '9' && digit) return String.fromCodePoint(digit + c.charCodeAt(0) - 48);
    return c;
  }).join('');
}
const FUNCTIONS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'sinh', 'cosh', 'tanh', 'arcsin', 'arccos', 'arctan',
  'log', 'ln', 'lg', 'exp', 'det', 'dim', 'ker', 'gcd', 'deg', 'arg', 'hom', 'Pr', 'mod']);
const LIMITED = new Set(['lim', 'max', 'min', 'sup', 'inf', 'liminf', 'limsup']);
// brackets of matrix environments (same environment names as KaTeX)
const ENV_LIMIT = { pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', ''], rcases: ['', '}'] };
const LARGE = new Set(['∑', '∏', '∫', '∮']);

export function texMathml(tex, block = true) {
  const j = [];
  const s = String(tex || '');
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '\\') {
      const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i));
      j.push({ t: 'k', v: m[1] }); i += m[0].length;
    } else if (/\s/.test(c)) i++;
    else if (/\d/.test(c)) { const m = /^\d+(\.\d+)?/.exec(s.slice(i)); j.push({ t: 'n', v: m[0] }); i += m[0].length; }
    else { j.push({ t: 'c', v: c }); i++; }
  }
  let k = 0;
  const group = () => {
    if (j[k] && j[k].t === 'c' && j[k].v === '{') {
      k++;
      const out = [];
      while (k < j.length && !(j[k].t === 'c' && j[k].v === '}')) out.push(atom());
      k++;
      return `<mrow>${out.join('')}</mrow>`;
    }
    return atom(true);
  };
  // raw text inside {...} (\begin{pmatrix}, \mathbb{R}, \operatorname{rank})
  const rawGroup = () => {
    let t = '';
    if (j[k] && j[k].t === 'c' && j[k].v === '{') {
      k++;
      while (k < j.length && !(j[k].t === 'c' && j[k].v === '}')) { t += j[k].t === 'k' ? '\\' + j[k].v : j[k].v; k++; }
      k++;
    } else if (j[k]) { t = j[k].v; k++; }
    return t;
  };
  // \begin{env} ... \end{env}: & separates columns, \\ separates rows
  const env = () => {
    const label = rawGroup().replace(/\*$/, '');
    if (label === 'array') rawGroup();
    const rows = [[[]]];
    while (k < j.length) {
      const x = j[k];
      if (x.t === 'k' && x.v === 'end') { k++; rawGroup(); break; }
      if (x.t === 'c' && x.v === '&') { k++; rows[rows.length - 1].push([]); continue; }
      if (x.t === 'k' && x.v === '\\') { k++; rows.push([[]]); continue; }
      if (x.t === 'k' && x.v === 'hline') { k++; continue; }
      const row = rows[rows.length - 1];
      row[row.length - 1].push(atom());
    }
    const lastItem = rows[rows.length - 1];
    if (rows.length > 1 && lastItem.length === 1 && !lastItem[0].length) rows.pop();
    const align = /^(align|aligned|split|eqnarray)$/.test(label);
    const alignment = i => (/cases$/.test(label) ? 'left' : align ? (i % 2 ? 'left' : 'right') : 'center');
    const table = `<mtable class="tex-table${align ? ' aligned' : ''}">` + rows.map(r => `<mtr>${r.map((cellEl, i) =>
      `<mtd columnalign="${alignment(i)}" style="text-align:${alignment(i)}"><mrow>${cellEl.join('')}</mrow></mtd>`).join('')}</mtr>`).join('') + '</mtable>';
    const [a, b] = ENV_LIMIT[label] || ['', ''];
    const limitValue = c => (c ? `<mo stretchy="true" symmetric="true">${esc(c)}</mo>` : '');
    return `<mrow>${limitValue(a)}${table}${limitValue(b)}</mrow>`;
  };
  const lettered = (kind) => {
    const t = rawGroup();
    return /^[A-Za-z0-9]+$/.test(t) ? `<mi mathvariant="normal">${esc(convertLetter(t, kind))}</mi>` : `<mrow style="font-weight:bold">${esc(t)}</mrow>`;
  };
  const base = () => {
    const x = j[k++];
    if (!x) return '<mrow></mrow>';
    if (x.t === 'n') return `<mn>${x.v}</mn>`;
    if (x.t === 'c') {
      if (x.v === '{') { k--; return group(); }
      if (/[a-zA-Z]/.test(x.v)) return `<mi>${esc(x.v)}</mi>`;
      if (x.v === '-') return '<mo>−</mo>';
      if ('()[]|'.includes(x.v)) return `<mo stretchy="false">${esc(x.v)}</mo>`;
      return `<mo>${esc(x.v)}</mo>`;
    }
    const label = x.v;
    if (label === 'frac') { const a = group(); const b = group(); return `<mfrac>${a}${b}</mfrac>`; }
    if (label === 'sqrt') {
      if (j[k] && j[k].v === '[') {
        k++; const n = []; while (k < j.length && j[k].v !== ']') n.push(atom()); k++;
        const inner = group(); return `<mroot>${inner}<mrow>${n.join('')}</mrow></mroot>`;
      }
      return `<msqrt>${group()}</msqrt>`;
    }
    if (label === 'text' || label === 'mathrm') {
      let t = '';
      if (j[k] && j[k].v === '{') { k++; while (k < j.length && j[k].v !== '}') { t += j[k].t === 'k' ? '\\' + j[k].v : j[k].v; k++; } k++; }
      return `<mtext>${esc(t)}</mtext>`;
    }
    if (label === 'begin') return env();
    if (label === 'mathbb') return lettered('bb');
    if (label === 'mathcal' || label === 'mathscr') return lettered('cal');
    if (label === 'mathbf' || label === 'boldsymbol' || label === 'bm') {
      if (j[k] && j[k].v === '{' && j[k + 1] && /^[A-Za-z0-9]$/.test(j[k + 1].v) && j[k + 2]?.v === '}') return lettered('bf');
      return `<mrow style="font-weight:bold">${group()}</mrow>`;
    }
    if (label === 'operatorname') return `<mi>${esc(rawGroup())}</mi>`;
    if (label === 'binom') { const a = group(); const b = group(); return `<mrow><mo>(</mo><mfrac linethickness="0">${a}${b}</mfrac><mo>)</mo></mrow>`; }
    if (label === 'dot') return `<mover accent="true">${group()}<mo>˙</mo></mover>`;
    if (label === 'ddot') return `<mover accent="true">${group()}<mo>¨</mo></mover>`;
    if (label === 'tilde' || label === 'widetilde') return `<mover accent="true">${group()}<mo>~</mo></mover>`;
    if (label === 'underline') return `<munder accentunder="true">${group()}<mo>_</mo></munder>`;
    if (label === 'overbrace') return `<mover>${group()}<mo stretchy="true">⏞</mo></mover>`;
    if (label === 'underbrace') return `<munder>${group()}<mo stretchy="true">⏟</mo></munder>`;
    if (label === 'displaystyle' || label === 'textstyle' || label === '!' || label === 'limits' || label === 'nolimits') return '';
    if (label === 'qquad') return '<mspace width="2em"/>';
    if (label === ' ') return '<mspace width="0.3em"/>';
    if (label === 'vec') return `<mover accent="true">${group()}<mo>→</mo></mover>`;
    if (label === 'hat') return `<mover accent="true">${group()}<mo>^</mo></mover>`;
    if (label === 'bar' || label === 'overline') return `<mover accent="true">${group()}<mo>¯</mo></mover>`;
    const takeLimit = () => { const d = j[k++]; return d ? (d.v === '.' ? '' : d.t === 'k' ? (SYMBOL[d.v] || d.v) : d.v) : ''; };
    if (label === 'left') {
      const a = takeLimit();
      const inner = [];
      while (k < j.length && !(j[k].t === 'k' && j[k].v === 'right')) inner.push(atom());
      k++;
      const b = takeLimit();
      const mo = v => (v ? `<mo stretchy="true" fence="true" symmetric="true">${esc(v)}</mo>` : '');
      return `<mrow>${mo(a)}${inner.join('')}${mo(b)}</mrow>`;
    }
    if (label === 'right') return `<mo stretchy="true">${esc(takeLimit())}</mo>`;
    if (label === ',' || label === ';' || label === 'quad') return '<mspace width="0.4em"/>';
    if (label === '\\') return '<mspace linebreak="newline"/>';
    const yi = GREEK.indexOf(label);
    if (yi >= 0) return `<mi>${GREEK_LOWER[yi]}</mi>`;
    if (SYMBOL[label]) return LARGE.has(SYMBOL[label]) ? `<mo largeop="true">${SYMBOL[label]}</mo>` : `<mo>${SYMBOL[label]}</mo>`;
    if (LIMITED.has(label)) return `<mo movablelimits="true" form="prefix">${label}</mo>`;
    if (FUNCTIONS.has(label)) return `<mi>${label}</mi>`;
    return `<mi>${esc(label)}</mi>`;
  };
  const atom = (single) => {
    let b = base();
    if (single) return b;
    let bottomSide = null, headerBar = null;
    for (let kind = 0; kind < 2; kind++) {
      if (j[k] && j[k].t === 'c' && j[k].v === '_') { k++; bottomSide = group(); }
      else if (j[k] && j[k].t === 'c' && j[k].v === '^') { k++; headerBar = group(); }
    }
    const big = /largeop|movablelimits/.test(b);
    if (bottomSide && headerBar) return big ? `<munderover>${b}${bottomSide}${headerBar}</munderover>` : `<msubsup>${b}${bottomSide}${headerBar}</msubsup>`;
    if (bottomSide) return big ? `<munder>${b}${bottomSide}</munder>` : `<msub>${b}${bottomSide}</msub>`;
    if (headerBar) return big ? `<mover>${b}${headerBar}</mover>` : `<msup>${b}${headerBar}</msup>`;
    return b;
  };
  const out = [];
  while (k < j.length) out.push(atom());
  return `<math display="${block ? 'block' : 'inline'}"><mrow>${out.join('')}</mrow></math>`;
}

// code highlighting
// Without a library: per-language comment style, keywords and type/register
// a small lexer that works with these lists.

const C_COMMENT = '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/';
const ARRAY = `"(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\``;
const DOUBLE_ARRAY = '"(?:[^"\\\\\\n]|\\\\.)*"';
const NUMBER = '\\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b';
const HEX_H = '\\b(?:[0-9][0-9a-fA-F]*[hH]|[01]+[bB]|0[xX][0-9a-fA-F]+|\\d+)\\b';
const LINE_START_KEYS = class_name => `(?<=^|\\n)[ \\t]*-?[ \\t]*[\\w.-]+(?=[ \\t]*${class_name})`;

const C_KEYWORDS = 'if else for while do return switch case break continue default goto sizeof typedef struct union enum const static extern volatile register inline';
const C_TYPES = 'int char float double void long short unsigned signed bool size_t uint8_t uint16_t uint32_t int8_t int16_t int32_t FILE NULL true false';
const JS_KEYWORDS = 'async await break case catch class const continue debugger default delete do else export extends false finally for from function get if import in instanceof let new null of return set static super switch this throw true try typeof undefined var void while with yield';

const LANGUAGES = {
  plain: { name: 'Plain text', flatView: true },
  python: { name: 'Python', comment: '#[^\\n]*', stringValue: `"""[\\s\\S]*?"""|'''[\\s\\S]*?'''|[rbfu]?${ARRAY}`,
    ek: [['@[A-Za-z_][\\w.]*', 'token-function']],
    keyword: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield match case',
    type: 'int float str list dict set tuple bool bytes object range len print self cls super type isinstance enumerate zip open map filter sorted' },
  javascript: { name: 'JavaScript', keyword: JS_KEYWORDS, type: 'console document window Math JSON Array Object String Number Promise Map Set Date Error RegExp' },
  typescript: { name: 'TypeScript', keyword: JS_KEYWORDS + ' interface type enum implements private public protected readonly abstract declare namespace keyof as is',
    type: 'string number boolean any unknown never void object Record Partial Promise Array Map Set' },
  java: { name: 'Java', ek: [['@[A-Za-z_]\\w*', 'token-function']], keyword: 'abstract assert break case catch class continue default do else enum extends final finally for if implements import instanceof interface native new package private protected public return static super switch synchronized this throw throws transient try volatile while var record true false null',
    type: 'int long short byte char float double boolean void String Integer List Map ArrayList HashMap Object System' },
  c: { name: 'C', ek: [['#[ \\t]*[a-z]+', 'token-keyword']], keyword: C_KEYWORDS, type: C_TYPES + ' printf scanf malloc free' },
  cpp: { name: 'C++', ek: [['#[ \\t]*[a-z]+', 'token-keyword']], keyword: C_KEYWORDS + ' class public private protected virtual override template typename namespace using new delete this try catch throw auto constexpr nullptr operator friend',
    type: C_TYPES + ' std string vector map set cout cin endl unique_ptr shared_ptr' },
  csharp: { name: 'C#', keyword: 'abstract as base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new null operator out override params private protected public readonly ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using virtual volatile while async await var get set true false',
    type: 'int long short byte char float double decimal bool string object void List Dictionary Task Console' },
  go: { name: 'Go', keyword: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil',
    type: 'int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 float32 float64 string bool byte rune error make len cap append fmt' },
  rust: { name: 'Rust', ek: [['[A-Za-z_]\\w*!', 'token-function'], ["'[a-z]\\w*\\b(?!')", 'token-type']], stringValue: DOUBLE_ARRAY,
    keyword: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
    type: 'i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box Some None Ok Err' },
  kotlin: { name: 'Kotlin', keyword: 'as break class continue do else false for fun if in interface is null object package return super this throw true try typealias val var when while by companion data enum init inner lateinit open override private protected public sealed suspend',
    type: 'Int Long Short Byte Double Float Boolean Char String Unit Any List Map Set println' },
  swift: { name: 'Swift', keyword: 'associatedtype class deinit enum extension func import init inout internal let open operator private protocol public static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch false is nil rethrows self super throw throws true try async await',
    type: 'Int Double Float Bool String Character Array Dictionary Set Optional print' },
  php: { name: 'PHP', comment: C_COMMENT + '|#[^\\n]*', ek: [['\\$[A-Za-z_]\\w*', 'token-type']],
    keyword: 'abstract and array as break case catch class clone const continue declare default do echo else elseif empty endforeach endif extends final finally fn for foreach function global if implements include instanceof interface isset namespace new or print private protected public require require_once return static switch throw trait try unset use var while yield true false null' },
  ruby: { name: 'Ruby', comment: '#[^\\n]*', ek: [['@{1,2}[A-Za-z_]\\w*', 'token-type'], [':[A-Za-z_]\\w*', 'token-number']],
    keyword: 'alias and begin break case class def defined do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield attr_accessor require puts' },
  dart: { name: 'Dart', keyword: 'abstract as assert async await break case catch class const continue default do dynamic else enum export extends extension external factory false final finally for get if implements import in is late library mixin new null on operator part required rethrow return set static super switch this throw true try typedef var void while with yield',
    type: 'int double num String bool List Map Set Future Stream Widget print' },
  scala: { name: 'Scala', keyword: 'abstract case catch class def do else extends false final finally for forSome if implicit import lazy match new null object override package private protected return sealed super this throw trait try true type val var while with yield given using then',
    type: 'Int Long Double Float Boolean Char String Unit Any List Map Option Some None println' },
  r: { name: 'R', comment: '#[^\\n]*', keyword: 'if else repeat while function for in next break TRUE FALSE NULL Inf NaN NA library return',
    type: 'c list data.frame vector matrix print paste length mean sum' },
  matlab: { name: 'MATLAB', comment: '%\\{[\\s\\S]*?%\\}|%[^\\n]*', stringValue: DOUBLE_ARRAY + "|'(?:[^'\\n]|'')*'",
    keyword: 'break case catch classdef continue else elseif end for function global if otherwise parfor persistent return spmd switch try while',
    type: 'zeros ones eye rand size length disp plot figure imread imshow rgb2gray fft abs sum mean' },
  lua: { name: 'Lua', comment: '--\\[\\[[\\s\\S]*?\\]\\]|--[^\\n]*', keyword: 'and break do else elseif end false for function goto if in local nil not or repeat return then true until while',
    type: 'print pairs ipairs table string math require' },
  perl: { name: 'Perl', comment: '#[^\\n]*', ek: [['[$@%][A-Za-z_]\\w*', 'token-type']], keyword: 'my our local sub if elsif else unless while until for foreach last next redo return use package require print' },
  haskell: { name: 'Haskell', comment: '\\{-[\\s\\S]*?-\\}|--[^\\n]*', stringValue: DOUBLE_ARRAY,
    keyword: 'case class data default deriving do else if import in infix infixl infixr instance let module newtype of then type where',
    type: 'Int Integer Float Double Bool Char String Maybe Either IO Just Nothing True False' },
  elixir: { name: 'Elixir', comment: '#[^\\n]*', ek: [[':[A-Za-z_]\\w*', 'token-number'], ['@[A-Za-z_]\\w*', 'token-type']],
    keyword: 'def defp defmodule defstruct defmacro do end fn if else unless case cond with when in import alias require use true false nil and or not' },
  sql: { name: 'SQL', comment: '--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/', smallSize: true,
    keyword: 'select from where insert into values update set delete create alter drop table view index trigger join left right inner outer full cross on group by order having limit offset and or not null is in between like as distinct union all exists case when then else end primary key foreign references default unique check begin commit rollback transaction pragma with returning',
    type: 'int integer text varchar char real float double boolean date datetime timestamp blob count sum avg min max coalesce' },
  bash: { name: 'Bash', comment: '#[^\\n]*', ek: [['\\$\\{?[A-Za-z_]\\w*\\}?|\\$[0-9#?@*$!]', 'token-type']],
    keyword: 'if then else elif fi for in do done while until case esac function select return exit break continue local export readonly declare',
    type: 'echo cd ls grep cat sed awk find chmod mkdir rm cp mv sudo apt pip go curl' },
  powershell: { name: 'PowerShell', comment: '<#[\\s\\S]*?#>|#[^\\n]*', smallSize: true, ek: [['\\$[\\w:]+', 'token-type'], ['\\b[A-Z][a-z]+-[A-Z][A-Za-z]+\\b', 'token-function']],
    keyword: 'begin break catch class continue data do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using while -eq -ne -gt -lt -ge -le -like -match -and -or -not' },
  html: { name: 'HTML', customFlag: 'isaretleme' },
  xml: { name: 'XML', customFlag: 'isaretleme' },
  css: { name: 'CSS', comment: '\\/\\*[\\s\\S]*?\\*\\/', ek: [['@[a-z-]+', 'token-keyword'], ['#[0-9a-fA-F]{3,8}\\b', 'token-number'], ['(?<=[{;]\\s*)-?[a-z-]+(?=\\s*:)', 'token-function'], ['!important', 'token-keyword']],
    identityValue: '-?[A-Za-z_][\\w-]*' },
  scss: { name: 'SCSS', comment: C_COMMENT, ek: [['@[a-z-]+', 'token-keyword'], ['\\$[\\w-]+', 'token-type'], ['#[0-9a-fA-F]{3,8}\\b', 'token-number'], ['(?<=[{;]\\s*)-?[a-z-]+(?=\\s*:)', 'token-function']],
    identityValue: '-?[A-Za-z_][\\w-]*' },
  json: { name: 'JSON', comment: '', ek: [[`${DOUBLE_ARRAY}(?=\\s*:)`, 'token-function']], stringValue: DOUBLE_ARRAY, keyword: 'true false null' },
  yaml: { name: 'YAML', comment: '#[^\\n]*', ek: [[LINE_START_KEYS(':'), 'token-function']], keyword: 'true false null yes no on off' },
  toml: { name: 'TOML', comment: '#[^\\n]*', ek: [['\\[\\[?[^\\]\\n]+\\]\\]?', 'token-keyword'], [LINE_START_KEYS('='), 'token-function']], keyword: 'true false' },
  ini: { name: 'INI', comment: '[;#][^\\n]*', ek: [['\\[[^\\]\\n]+\\]', 'token-keyword'], [LINE_START_KEYS('='), 'token-function']], stringValue: DOUBLE_ARRAY },
  markdown: { name: 'Markdown', customFlag: 'markdown' },
  latex: { name: 'LaTeX', comment: '%[^\\n]*', stringValue: '\\$\\$[\\s\\S]*?\\$\\$|\\$[^$\\n]*\\$', ek: [['\\\\[A-Za-z]+\\*?', 'token-keyword']], identityValue: '(?!)' },
  dockerfile: { name: 'Dockerfile', comment: '#[^\\n]*', keyword: 'FROM RUN CMD LABEL EXPOSE ENV ADD COPY ENTRYPOINT VOLUME USER WORKDIR ARG ONBUILD STOPSIGNAL HEALTHCHECK SHELL AS', ek: [['\\$\\{?\\w+\\}?', 'token-type']] },
  makefile: { name: 'Makefile', comment: '#[^\\n]*', ek: [['(?<=^|\\n)[\\w./%-]+(?=\\s*:)', 'token-function'], ['\\$[({][\\w@<^]+[)}]|\\$[@<^*?]', 'token-type']], keyword: 'ifeq ifneq ifdef ifndef else endif include define endef export' },
  graphql: { name: 'GraphQL', comment: '#[^\\n]*', ek: [['\\$\\w+', 'token-type']], keyword: 'query mutation subscription fragment on type input enum interface union scalar schema extend implements directive true false null',
    type: 'Int Float String Boolean ID' },
  diff: { name: 'Diff', customFlag: 'diff' },
  // Microprocessors course: 8085 and 8086 instructions, registers and symbolic prefixes
  assembly: { name: 'Assembly (8085/8086)', comment: ';[^\\n]*', smallSize: true, number: HEX_H, identityValue: '[A-Za-z_.?@][\\w.?@]*', ek: [['(?<=^|\\n)[ \\t]*[A-Za-z_.?@][\\w.?@]*(?=:)', 'token-function']],
    keyword: 'mov mvi lxi lda sta lhld shld ldax stax xchg sphl pchl xthl add name adc aci sub sui sbb sbi inr dcr inx dcx dad daa main ani ora ori xra xri cmp cpi rlc rrc ral rar cma cmc stc jmp jc jnc jz jnz jp jm jpe jpo call cc cnc cz cnz cp cm cpe cpo ret rc rnc rz rnz rp rm rpe rpo rst push pop in out ei di hlt nop rim sim '
      + 'movsb movsw movs lods lodsb lodsw stos stosb stosw scas scasb cmps cmpsb rep repe repne repz repnz lea lds les xlat lahf sahf pushf popf inc dec neg mul imul div idiv cbw cwd and or xor not test shl shr sal sar rol ror rcl rcr je jne jg jge jl jle ja jae jb jbe jcxz jo jno js jns loop loope loopne loopz loopnz int into iret clc cld cli std sti cmc wait lock esc '
      + 'org db dw dd dq dt equ end proc endp segment ends assume model stack data code offset ptr byte word dword near far macro endm include public extrn .model .stack .data .code .startup .exit',
    type: 'a b c d e h l m sp psw pc ax bx cx dx si di bp ip al ah bl bh cl ch dl dh cs ds es ss flags' },
  verilog: { name: 'Verilog', ek: [["\\d+'[bodhBODH][0-9a-fA-F_xzXZ]+", 'token-number'], ['`\\w+', 'token-keyword'], ['\\$\\w+', 'token-function']],
    keyword: 'module endmodule input output inout wire reg logic always always_ff always_comb assign begin end if else case endcase default for posedge negedge parameter localparam initial integer function endfunction task endtask generate endgenerate genvar' },
  vhdl: { name: 'VHDL', comment: '--[^\\n]*', smallSize: true, stringValue: DOUBLE_ARRAY + "|'[01XZ]'",
    keyword: 'library use entity is port in out inout end architecture of signal begin process if then else elsif case when others loop for while generate component map constant variable type subtype array range to downto and or not xor nand nor rising_edge falling_edge',
    type: 'std_logic std_logic_vector integer natural boolean bit bit_vector unsigned signed ieee std_logic_1164 numeric_std' },
  arduino: { name: 'Arduino', ek: [['#[ \\t]*[a-z]+', 'token-keyword']], keyword: C_KEYWORDS + ' class public private',
    type: C_TYPES + ' byte word boolean String HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN Serial setup loop' },
};
const LANG_ALIASES = { js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash',
  ps1: 'powershell', 'c++': 'cpp', 'c#': 'csharp', cs: 'csharp', asm: 'assembly', nasm: 'assembly', '8085': 'assembly', '8086': 'assembly',
  yml: 'yaml', md: 'markdown', tex: 'latex', golang: 'go', rs: 'rust', kt: 'kotlin', rb: 'ruby', htm: 'html', svg: 'xml', ino: 'arduino',
  docker: 'dockerfile', make: 'makefile', text: 'plain', txt: 'plain', 'plain text': 'plain' };

export const CODE_LANGUAGES = Object.keys(LANGUAGES);
export const codeLangName = d => LANGUAGES[d]?.name || LANGUAGES[LANG_ALIASES[d]]?.name || d;

const span = (class_name, text) => (class_name ? `<span class="${class_name}">${esc(text)}</span>` : esc(text));

function highlightMarkup(codeText) {
  const re = /<!--[\s\S]*?-->|<\/?[A-Za-z!?][^>]*>?/g;
  let out = '', lastItem = 0, m;
  while ((m = re.exec(codeText))) {
    out += esc(codeText.slice(lastItem, m.index));
    if (m[0].startsWith('<!--')) out += span('token-comment', m[0]);
    else {
      const p = /^(<\/?[!?]?)([\w:.-]*)([\s\S]*?)(\/?>|\?>)?$/.exec(m[0]);
      let inner = '';
      const ar = /([\w:.@-]+)(\s*=\s*)?("[^"]*"|'[^']*'|[^\s"'>]+)?/g;
      let n = 0, a;
      while ((a = ar.exec(p[3]))) {
        inner += esc(p[3].slice(n, a.index)) + span('token-function', a[1]) + esc(a[2] || '') + (a[3] ? span('token-string', a[3]) : '');
        n = ar.lastIndex;
      }
      inner += esc(p[3].slice(n));
      out += esc(p[1]) + span('token-keyword', p[2]) + inner + esc(p[4] || '');
    }
    lastItem = re.lastIndex;
  }
  return out + esc(codeText.slice(lastItem));
}

function highlightDiff(codeText) {
  return codeText.split('\n').map(s => span(s.startsWith('+') ? 'token-added' : s.startsWith('-') ? 'token-removed' : s.startsWith('@@') ? 'token-keyword' : '', s)).join('\n');
}

function markdownRenklendir(codeText) {
  return codeText.split('\n').map(s => {
    if (/^#{1,6}\s/.test(s)) return span('token-keyword', s);
    if (/^\s*>/.test(s)) return span('token-comment', s);
    let out = '';
    const on = /^(\s*(?:[-*+]|\d+\.)\s(?:\[[ xX]\]\s)?)/.exec(s);
    if (on) { out += span('token-number', on[1]); s = s.slice(on[1].length); }
    const re = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\[[^\]]*\]\([^)]*\))/g;
    let lastItem = 0, m;
    while ((m = re.exec(s))) {
      out += esc(s.slice(lastItem, m.index)) + span(m[1] ? 'token-string' : m[2] ? 'token-keyword' : 'token-function', m[0]);
      lastItem = re.lastIndex;
    }
    return out + esc(s.slice(lastItem));
  }).join('\n');
}

const compiled = new Map();
function langRules(language) {
  if (compiled.has(language)) return compiled.get(language);
  const d = LANGUAGES[language] || LANGUAGES[LANG_ALIASES[language]] || LANGUAGES.plain;
  const norm = x => (d.smallSize ? x.toLowerCase() : x);
  const rules = [[d.comment === undefined ? C_COMMENT : d.comment, 'token-comment'], ...(d.ek || []), [d.stringValue || ARRAY, 'token-string'], [d.number || NUMBER, 'token-number'], [d.identityValue || '[A-Za-z_$][\\w$]*', null]]
    .filter(([p]) => p);
  const outcome = {
    d, norm, ruleList: rules,
    re: new RegExp(rules.map(([p]) => `(${p})`).join('|'), 'g'),
    keyword: new Set((d.keyword || '').split(' ').filter(Boolean).map(norm)),
    type: new Set((d.type || '').split(' ').filter(Boolean).map(norm)),
  };
  compiled.set(language, outcome);
  return outcome;
}

export function highlightCode(codeText, language) {
  const k = langRules(language);
  if (k.d.flatView) return esc(codeText);
  if (k.d.customFlag === 'isaretleme') return highlightMarkup(codeText);
  if (k.d.customFlag === 'diff') return highlightDiff(codeText);
  if (k.d.customFlag === 'markdown') return markdownRenklendir(codeText);
  const re = k.re;
  re.lastIndex = 0;
  let out = '', lastItem = 0, m;
  while ((m = re.exec(codeText))) {
    if (!m[0]) { re.lastIndex++; continue; }
    out += esc(codeText.slice(lastItem, m.index));
    const gi = m.findIndex((x, i) => i > 0 && x !== undefined) - 1;
    const class_name = k.ruleList[gi][1];
    if (class_name) out += span(class_name, m[0]);
    else {
      const w = k.norm(m[0]);
      const func = codeText[m.index + m[0].length] === '(';
      out += span(k.keyword.has(w) ? 'token-keyword' : k.type.has(w) ? 'token-type' : func ? 'token-function' : '', m[0]);
    }
    lastItem = re.lastIndex;
  }
  return out + esc(codeText.slice(lastItem));
}
