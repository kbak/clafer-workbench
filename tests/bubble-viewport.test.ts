import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChartViewport } from '../src/results/chart-viewport.ts';
import { chartTick } from '../src/results/chart-scale.ts';
import { decimal, rational } from '../src/results/exact.ts';
// [utest->req~bubble-viewport~1]
test('viewport zoom preserves its raw anchor, pan is independent and reset restores every coordinate', () => {
  const view = new ChartViewport();
  for (const [factor, x, y] of [[2,.25,.75],[.4,.8,.2],[10,0,1]]) {
    const originalX = view.coordinate(x!, 'x'), originalY = view.coordinate(y!, 'y');
    view.zoom(factor!, x!, y!); const point = view.position(originalX, originalY);
    assert.ok(Math.abs(point.x - x!) < 1e-12); assert.ok(Math.abs(point.y - y!) < 1e-12);
  }
  const before = view.value; view.pan(.1,-.3); assert.equal(view.value.scale, before.scale); assert.equal(view.value.x, before.x+.1);
  view.reveal(0,1); const shown = view.position(0,1); assert.ok(shown.x >= 0 && shown.x <= 1 && shown.y >= 0 && shown.y <= 1);
  view.reset(); assert.deepEqual(view.value, { scale: 1, x: 0, y: 0 }); assert.deepEqual(view.position(.3,.7), { x: .3, y: .7 });
});
// [utest->req~bubble-viewport~1]
test('finite zoom limits preserve the pointer anchor, and invalid transforms leave the last view intact', () => {
  const view = new ChartViewport(); view.zoom(1e20,.2,.4); assert.equal(view.value.scale,1e6);
  assert.ok(Math.abs(view.position(.2,.4).x-.2) < 1e-9); view.zoom(1e-30); assert.equal(view.value.scale,1e-6);
  const before = view.value;
  for (const value of [0,-1,NaN,Infinity]) assert.throws(() => view.zoom(value));
  assert.throws(() => view.pan(Infinity,0)); assert.deepEqual(view.value,before);
});
// [utest->req~bubble-viewport~1]
test('axis labels interpolate exact large raw values, fractions, negatives and huge common exponents', () => {
  const min = decimal('9007199254740993'), max = decimal('9007199254740996');
  assert.equal(chartTick(min,max,.25),'9007199254740993.75'); assert.equal(chartTick(min,max,.75),'9007199254740995.25');
  assert.equal(chartTick(rational('1/3'),decimal('1'),.5),'2/3');
  assert.equal(chartTick(decimal('-7'),decimal('-3'),1.5),'-1');
  assert.equal(chartTick(decimal('-7'),decimal('-3'),-1),'-11');
  assert.equal(chartTick(decimal('4'),decimal('4'),123),'4'); assert.equal(chartTick(decimal('0'),decimal('0'),-123),'0');
  assert.equal(chartTick(decimal('1e200000'),decimal('3e200000'),.5),'2e200000');
  assert.equal(chartTick(decimal('0'),decimal('0.001'),.25),'0.00025');
  assert.equal(chartTick(decimal('1e45'),decimal('1e45'),.5),'1e45');
  assert.match(chartTick(decimal('100000000000000000000000000000000000000000'),decimal('100000000000000000000000000000000000000001'),.5),/^1\.0+5e41$/);
  assert.throws(() => chartTick(decimal('1'),decimal('2e200000'),.5),/expansion/);
  const view = new ChartViewport(); assert.equal(view.reveal(.5, .5), false); view.pan(2, 0); assert.equal(view.reveal(.5, .5), true);
});
