// Checks the engine rules
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const E = require('./engine.js');

const mat = (t, name = 'n') => ({ name, from: 1, to: 9, paged: true, pages: t.map((x, i) => ({ n: i + 1, t: x })) });
const opt = { options: 4, types: Object.keys(E.TYPES), subjects: ['Costing'] };
const raw = { type: 'concept', subject: 'Costing', topic: 't', difficulty: 'easy', stem: 's', options: ['w', 'x', 'y', 'z'], why: 'b', answer: 'C', quote: '' };

// Reading questions from a stream split at every character, with braces and quotes in strings
{
  const text = 'ok\n' + JSON.stringify({ ...raw, stem: 'a } " { b' }) + '\n{bad}\n' + JSON.stringify(raw);
  const read = E.reader(); let got = [];
  for (let i = 1; i <= text.length; i++) got.push(...read(text.slice(0, i)));
  assert.equal(got.length, 2); assert.equal(got[0].stem, 'a } " { b');
}
// Validation
assert.equal(E.clean(raw, opt).a, 2);
assert.equal(E.clean({ ...raw, answer: 'E' }, opt), null);
assert.equal(E.clean({ ...raw, answer: '' }, opt), null);
assert.equal(E.clean({ ...raw, options: ['w', 'w', 'y', 'z'] }, opt), null);
assert.equal(E.clean({ ...raw, type: 'assertion', lines: ['one'] }, opt), null);
// The answer can be a letter or an option's full text, and a sentence is never mistaken for a letter
{
  const o = ['By contribution per unit of the limiting factor', 'By P/V ratio', 'A is true, but R is false', 'Cost'], a = (answer) => E.clean({ ...raw, options: o, answer }, opt)?.a;
  assert.equal(a('By contribution per unit of the limiting factor'), 0); assert.equal(a('A is true, but R is false.'), 2); assert.equal(a('cost'), 3);
  for (const x of ['B', '(B)', 'b)', 'Option B', 'B. By P/V ratio']) assert.equal(a(x), 1, x);
  for (const x of ['By something else', 'Both', 'B. Cost', 'E', '']) assert.equal(a(x), undefined, x);
}
// Shuffling keeps the right answer right
for (let i = 0; i < 50; i++) { const q = E.shuffle(E.clean(raw, opt)); assert.equal(q.options[q.a], 'y'); }
// Answer check drops disagreements, "X" and missing verdicts
{
  const q = E.clean(raw, opt);
  assert.equal(E.agree([q, q, q, q], [{ n: 1, answer: 'C' }, { n: 2, answer: 'B' }, { n: 3, answer: 'X' }]).length, 1);
}
// Quotes are found despite punctuation and line breaks, and across a page break
{
  const m = [mat(['Fixed cost is\nwritten off in full, against', 'contribution of the period. Other text.'])];
  assert.deepEqual(E.locate('fixed cost is written off in full', m), { name: 'n', page: 1 });
  assert.equal(E.locate('written off in full against contribution of the period', m).page, 1);
  assert.equal(E.locate('Other text ... written off in full against contribution', m).page, 1);
  assert.equal(E.locate('this sentence is not in the notes at all', m), null);
}
// Planning covers the whole material and the exact count
{
  const c = Array.from({ length: 5 }, (_, i) => 'c' + i), p = E.plan(c, 25);
  assert.deepEqual(p.batches.map((b) => b.n), [10, 10, 5]); assert.equal(p.used, 5);
  assert.equal(E.plan(['a'], 50).batches.length, 5);
  const big = E.chunk([mat(['अ'.repeat(400000)])]);
  assert.ok(E.plan(big, 10).batches.every((b) => E.bytes(b.text) < 200000));
}
// Marks: 2 marks each, one-fourth penalty
{
  const q = E.clean(raw, opt), r = E.score([q, q, q, q], [2, 0, null, 2], { marks: 2, penalty: 0.25 });
  assert.equal(r.marks, 3.5); assert.equal(r.pct, 43.75); assert.equal(r.blank, 1);
}
console.log('Engine checks passed');
