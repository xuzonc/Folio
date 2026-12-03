const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../content/core.js");

const fixturePath = path.join(__dirname, "fixtures", "sdt-academic.json");
const snapshot = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

const actual = core.extractDocumentFromSDT(snapshot.structure, snapshot.blockFontMeta ?? null);
const expected = snapshot.golden;

assert.equal(actual.items.length, expected.items.length, "items length mismatch");
for (let i = 0; i < expected.items.length; i++) {
  const a = actual.items[i];
  const e = expected.items[i];
  const label = `item[${i}] (${e.id})`;
  assert.equal(a.id, e.id, `${label} id`);
  assert.equal(a.type, e.type, `${label} type`);
  assert.equal(a.text, e.text, `${label} text`);
  assert.equal(a.heading, e.heading, `${label} heading`);
  assert.equal(a.isDocTitle, e.isDocTitle, `${label} isDocTitle`);
  assert.equal(a.isReference, e.isReference, `${label} isReference`);
  assert.equal(a.isMath, e.isMath, `${label} isMath`);
  assert.equal(a.translatable, e.translatable, `${label} translatable`);
  assert.deepEqual(a.visualRefs, e.visualRefs, `${label} visualRefs`);
  assert.equal(a.pageIndex, e.pageIndex, `${label} pageIndex`);
}

assert.equal(actual.figures.length, expected.figures.length, "figures length mismatch");
for (let i = 0; i < expected.figures.length; i++) {
  const a = actual.figures[i];
  const e = expected.figures[i];
  const label = `figure[${i}] (${e.key})`;
  assert.equal(a.key, e.key, `${label} key`);
  assert.equal(a.label, e.label, `${label} label`);
  assert.equal(a.pageIndex, e.pageIndex, `${label} pageIndex`);
  assert.equal(a.captionPageIndex, e.captionPageIndex, `${label} captionPageIndex`);
  assert.equal(a.caption, e.caption, `${label} caption`);
}

assert.deepEqual(actual.refToFigureKey, expected.refToFigureKey, "refToFigureKey mismatch");

console.log(
  `PASS: SDT golden snapshot (${actual.items.length} items, ${actual.figures.length} figures, ${Object.keys(actual.refToFigureKey).length} refToFigureKey)`
);
