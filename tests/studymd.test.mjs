import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBlocks, parseInline } from '../app/web/js/studymd.js';

test('headings, paragraphs and lists', () => {
  const blocks = parseBlocks('# Title\nFirst line\nsecond line\n\n- one\n- two\n\n1. a\n2) b');
  assert.deepEqual(blocks.map(b => b.type), ['heading', 'p', 'ul', 'ol']);
  assert.equal(blocks[0].level, 1);
  assert.equal(blocks[1].text, 'First line\nsecond line');
  assert.deepEqual(blocks[2].items, ['one', 'two']);
  assert.deepEqual(blocks[3].items, ['a', 'b']);
});

test('fenced code keeps its content and language', () => {
  const blocks = parseBlocks('Look:\n```python\nprint("<b>hi</b>")\n```\nDone');
  assert.deepEqual(blocks.map(b => b.type), ['p', 'code', 'p']);
  assert.equal(blocks[1].lang, 'python');
  assert.equal(blocks[1].text, 'print("<b>hi</b>")');
});

test('unclosed code fence runs to the end without hanging', () => {
  const blocks = parseBlocks('```\nabc');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].text, 'abc');
});

test('inline bold and code', () => {
  assert.deepEqual(parseInline('a **b** `c` d'), [
    { type: 'text', text: 'a ' }, { type: 'bold', text: 'b' }, { type: 'text', text: ' ' },
    { type: 'code', text: 'c' }, { type: 'text', text: ' d' },
  ]);
});

test('unmatched markers stay plain text', () => {
  assert.deepEqual(parseInline('**open only'), [{ type: 'text', text: '**open only' }]);
});

test('empty input gives no blocks', () => {
  assert.deepEqual(parseBlocks(''), []);
  assert.deepEqual(parseBlocks(null), []);
});
