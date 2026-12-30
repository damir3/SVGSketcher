import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getHighlightedBadgeIds } from '../src/model/selection';
import { SketchDocument } from '../src/model/sketch';
import { CanvasInteraction } from '../src/canvas/interaction';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';

test('badge highlights combine direct and linked selections without selecting the linked constraints', () => {
	const sketch = new SketchDocument();
	const a = sketch.addPoint({ x: 0, y: 10 });
	const b = sketch.addPoint({ x: 40, y: 10 });
	const line = sketch.addLine(a.id, b.id);
	const horizontal = sketch.addHorizontalConstraint(a.id, b.id)!;
	const mid = sketch.addPoint({ x: 20, y: 10 });
	const midpoint = sketch.addMidpointConstraint(mid.id, line.id)!;
	const center = sketch.addPoint({ x: 50, y: 10 });
	const circle = sketch.addCircle(center.id, 10);
	const onCircle = sketch.addPointOnCircleConstraint(b.id, circle.id)!;

	assert.deepEqual(getHighlightedBadgeIds(sketch), new Set());
	sketch.selectEntity(line.id, 'line');
	assert.deepEqual(getHighlightedBadgeIds(sketch), new Set([horizontal.id, midpoint.id]));
	assert.equal(sketch.selection.constraintIds.size, 0);
	sketch.selectEntity(circle.id, 'circle', true);
	assert.deepEqual(getHighlightedBadgeIds(sketch), new Set([horizontal.id, midpoint.id, onCircle.id]));
	sketch.selectEntity(mid.id, 'point');
	sketch.selectEntity(onCircle.id, 'constraint', true);
	assert.deepEqual(getHighlightedBadgeIds(sketch), new Set([midpoint.id, onCircle.id]));
	assert.deepEqual(sketch.selection.constraintIds, new Set([onCircle.id]));
	sketch.clearSelection();
	assert.deepEqual(getHighlightedBadgeIds(sketch), new Set());
});

test('a click on a badge under the hit area of a point selects the constraint, and one on the marker the point', () => {
	const sketch = new SketchDocument();
	const viewport = new Viewport(800, 600);
	const a = sketch.addPoint(viewport.screenToWorld({ x: 200, y: 200 }));
	const b = sketch.addPoint(viewport.screenToWorld({ x: 300, y: 200 }));
	const horizontal = sketch.addHorizontalConstraint(a.id, b.id)!;
	const rect = { getAttribute: (name: string) => ({ x: '205', y: '191', width: '18', height: '18' })[name] ?? null };
	const badge = { style: {}, querySelector: () => rect, getAttribute: () => horizontal.id };
	const interaction: CanvasInteraction = Object.assign(Object.create(CanvasInteraction.prototype), {
		sketch,
		viewport,
		activeTool: 'select',
		lastClickPos: new Vec2(),
		svg: {
			style: {},
			getBoundingClientRect: () => ({ left: 0, top: 0 }),
			classList: { add() {}, remove() {} },
			querySelectorAll: () => [badge],
		},
		renderer: { clearPreviews() {} },
		highlightManager: { clear() {}, update() {} },
		render() {},
	});
	const pointEl = { getAttribute: (name: string) => (name === 'data-id' ? a.id : 'point') };
	const press = (clientX: number) => {
		const target = { closest: (selector: string) => (selector === '[data-id]' ? pointEl : null) };
		const e = { clientX, clientY: 200, button: 0, target } as unknown as MouseEvent;
		// Two presses must not count as a double click, however slow the test runs.
		Object.assign(interaction, { lastClickTime: Infinity });
		interaction['handleMouseDown'](e);
		interaction['handleMouseUp'](e);
	};
	press(209);
	assert.deepEqual([...sketch.selection.constraintIds], [horizontal.id]);
	assert.equal(sketch.selection.pointIds.size, 0);
	press(205);
	assert.deepEqual([...sketch.selection.pointIds], [a.id]);
	assert.equal(sketch.selection.constraintIds.size, 0);
});

test('a click on a small circle selects it, though the hit area of its center reaches there', () => {
	const sketch = new SketchDocument();
	const viewport = new Viewport(800, 600);
	const center = sketch.addPoint(viewport.screenToWorld({ x: 200, y: 200 }));
	const alone = sketch.addPoint(viewport.screenToWorld({ x: 300, y: 200 }));
	const circle = sketch.addCircle(center.id, 12 / viewport.zoom);
	const interaction: CanvasInteraction = Object.assign(Object.create(CanvasInteraction.prototype), {
		sketch,
		viewport,
		activeTool: 'select',
		lastClickPos: new Vec2(),
		svg: {
			style: {},
			getBoundingClientRect: () => ({ left: 0, top: 0 }),
			classList: { add() {}, remove() {} },
			querySelectorAll: () => [],
		},
		renderer: { clearPreviews() {} },
		highlightManager: { clear() {}, update() {} },
		render() {},
	});
	const press = (clientX: number, pointId: string) => {
		const pointEl = { getAttribute: (name: string) => (name === 'data-id' ? pointId : 'point') };
		const target = { closest: (selector: string) => (selector === '[data-id]' ? pointEl : null) };
		const e = { clientX, clientY: 200, button: 0, target } as unknown as MouseEvent;
		Object.assign(interaction, { lastClickTime: Infinity });
		interaction['handleMouseDown'](e);
		interaction['handleMouseUp'](e);
		return [[...sketch.selection.pointIds], [...sketch.selection.circleIds]];
	};
	assert.deepEqual(press(212, center.id), [[], [circle.id]]);
	assert.deepEqual(press(205, center.id), [[center.id], []]);
	assert.deepEqual(press(312, alone.id), [[alone.id], []], 'With nothing else there, the point is easy to hit');
});
