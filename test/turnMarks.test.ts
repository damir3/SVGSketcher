import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TurnMarksTool } from '../src/canvas/tools';
import { findArcNear, findCircleNear, findLineNear, findPointNear, findSplineNear } from '../src/canvas/hitTesting';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { centerMarkRing, findCenterMark, selectedCenterMarks, turnCenterMarks } from '../src/model/centerLines';
import { SketchDocument } from '../src/model/sketch';
import type { CenterMarkConstraint } from '../src/solver/constraints';

/** A flange around (10, 5): four holes in a ring, one nearer to the center, and a mark on each. */
function setup() {
	const sketch = new SketchDocument();
	const viewport = new Viewport(800, 600);
	const at = (x: number, y: number) => sketch.addPoint({ x, y }).id;
	const center = at(10, 5);
	const outline = sketch.addCircle(center, 50);
	const hole = (radius: number, degrees: number) => {
		const angle = (degrees * Math.PI) / 180;
		return sketch.addCircle(at(10 + radius * Math.cos(angle), 5 + radius * Math.sin(angle)), 4).id;
	};
	const ring = [30, 120, 210, 300].map(angle => hole(35, angle));
	const inner = hole(20, 45);
	for (const id of [...ring, inner]) sketch.setCenterMark(id, true);
	const mark = (id: string) => findCenterMark(sketch, id)!;
	const turned = () => [...ring, inner].map(id => mark(id).aroundId);
	const turnRing = (id: string, aroundId: string) =>
		turnCenterMarks(sketch, centerMarkRing(sketch, mark(id), sketch.getPoint(aroundId)), aroundId);
	return { sketch, viewport, at, center, outline, ring, inner, mark, turned, turnRing };
}

function startTool({ sketch, viewport }: ReturnType<typeof setup>, ...marks: CenterMarkConstraint[]) {
	const tool = new TurnMarksTool();
	const tools: string[] = [];
	for (const { id } of marks) sketch.selection.constraintIds.add(id);
	tool.activate({
		sketch,
		viewport,
		requestRender: () => {},
		setCursor: () => {},
		showToast: () => {},
		setTool: (id: string) => tools.push(id),
		findPointNear: (screen: Vec2) => findPointNear(sketch, viewport, screen),
		findLineNear: (screen: Vec2) => findLineNear(sketch, viewport, screen, 'turn_marks'),
		findCircleNear: (screen: Vec2) => findCircleNear(sketch, viewport, screen),
		findArcNear: (screen: Vec2) => findArcNear(sketch, viewport, screen),
		findSplineNear: (screen: Vec2) => findSplineNear(sketch, viewport, screen),
	} as any);
	const click = (x: number, y: number) => {
		const world = new Vec2(x, y);
		tool.onMouseDown({ world, screen: viewport.worldToScreen(world), raw: {} } as any);
	};
	return { tool, click, tools };
}

describe('Turning center marks', () => {
	it('turns the marks of the ring to its center, as one step to undo', () => {
		const { sketch, center, ring, mark, turned, turnRing } = setup();
		const { id, extend } = mark(ring[0]);
		turnRing(ring[0], center);
		assert.deepEqual(turned(), [center, center, center, center, undefined]);
		assert.deepEqual([mark(ring[0]).id, mark(ring[0]).extend], [id, extend]);
		const [[from, to]] = mark(ring[0]).getStrokes(sketch);
		assert.ok(Math.abs((to.y - from.y) / (to.x - from.x) - Math.tan(Math.PI / 6)) < 1e-6);
		sketch.undo();
		assert.deepEqual(turned(), Array(5).fill(undefined));
	});

	it('sets the ring upright again, and leaves marks that look elsewhere', () => {
		const { sketch, at, center, ring, inner, mark, turned, turnRing } = setup();
		const elsewhere = at(200, 0);
		turnRing(ring[3], elsewhere);
		assert.deepEqual(turned(), [undefined, undefined, undefined, elsewhere, undefined]);
		turnRing(inner, center);
		turnRing(ring[0], center);
		assert.deepEqual(turned(), [center, center, center, elsewhere, center]);
		sketch.setCenterMarksUpright(mark(ring[1]));
		assert.deepEqual(turned(), [undefined, undefined, undefined, elsewhere, center]);
		sketch.undo();
		assert.deepEqual(turned(), [center, center, center, elsewhere, center]);
	});

	it('leaves the marks of ellipses on their axes', () => {
		const { sketch, at, center, ring, mark, turnRing } = setup();
		const ellipse = sketch.addEllipse(at(45, 5), at(50, 5), at(45, 8)).id;
		sketch.setCenterMark(ellipse, true);
		turnRing(ring[0], center);
		assert.equal(mark(ellipse).aroundId, undefined);
		const offered = (id: string) => mark(id).sidebarPanel.render(panelContext(sketch)).includes('insp-turn-mark');
		assert.ok(!offered(ellipse));
		assert.ok(offered(ring[0]));
	});

	it('takes the center point or a circle around it, but not the hole itself', () => {
		const flange = setup();
		const { sketch, center, ring, mark, turned } = flange;
		const { tool, click, tools } = startTool(flange, mark(ring[0]));
		const [x, y] = [10 + 35 * Math.cos(Math.PI / 6), 5 + 35 * Math.sin(Math.PI / 6)];
		click(x, y);
		click(-150, 90);
		assert.deepEqual([turned()[0], tools], [undefined, []]);
		assert.ok(tool.canHighlight({ type: 'circle', id: flange.outline.id }));
		assert.ok(!tool.canHighlight({ type: 'circle', id: ring[0] }));
		click(10, 55);
		assert.deepEqual([turned()[0], tools], [center, ['select']]);
		sketch.undo();
		click(10, 5);
		assert.deepEqual([turned()[0], tools.length], [center, 2]);
		assert.ok(!tool.shouldExitOnUndo(sketch));
		sketch.setCenterMark(ring[0], false);
		assert.ok(tool.shouldExitOnUndo(sketch));
	});

	it('turns several selected marks and no others, at any distance', () => {
		const flange = setup();
		const { sketch, center, outline, ring, inner, mark, turned } = flange;
		// Its mark is at the very center, so it stays as it is.
		sketch.setCenterMark(outline.id, true);
		const { click, tools } = startTool(flange, mark(ring[0]), mark(ring[2]), mark(inner), mark(outline.id));
		click(10, 5);
		assert.deepEqual([turned(), tools], [[center, undefined, center, undefined, center], ['select']]);
		assert.equal(mark(outline.id).aroundId, undefined);
		sketch.undo();
		assert.deepEqual(turned(), Array(5).fill(undefined));
	});

	it('takes the marks of selected curves too', () => {
		const { sketch, at, center, ring, inner, mark } = setup();
		const [bare, alone] = [sketch.addCircle(at(100, 0), 4).id, at(120, 0)];
		const line = sketch.addLine(at(0, 90), at(9, 90)).id;
		for (const id of [ring[0], bare]) sketch.selection.circleIds.add(id);
		for (const id of [center, alone]) sketch.selection.pointIds.add(id);
		sketch.selection.lineIds.add(line);
		sketch.selection.constraintIds.add(mark(inner).id);
		const { marked, unmarked, turnable } = selectedCenterMarks(sketch);
		assert.deepEqual([marked, unmarked], [[ring[0]], [bare, alone]]);
		assert.deepEqual(new Set(turnable), new Set([mark(ring[0]), mark(inner)]));
	});

	it('is a button of the mark: to turn, or to set upright', () => {
		const { sketch, center, ring, mark, turned, turnRing } = setup();
		const press = () => {
			const tools: string[] = [];
			let click = () => {};
			const button = { addEventListener: (_: string, listener: () => void) => (click = listener) };
			const container: any = {
				querySelector: (selector: string) => (selector === '#insp-turn-mark' ? button : null),
				querySelectorAll: () => [],
			};
			const context = { ...panelContext(sketch), setTool: (id: string) => tools.push(id) } as any;
			const html = mark(ring[0]).sidebarPanel.render(context);
			mark(ring[0]).sidebarPanel.bindEvents(container, context);
			click();
			return { html, tools };
		};
		const first = press();
		assert.match(first.html, /Turn to Center…/);
		assert.deepEqual(first.tools, ['turn_marks']);
		turnRing(ring[0], center);
		const second = press();
		assert.match(second.html, /Set Upright/);
		assert.deepEqual([second.tools, turned()[0]], [[], undefined]);
	});
});

function panelContext(sketch: SketchDocument): any {
	return { sketch, renderPrimitivesSublist: () => '', renderConstraintsSublist: () => '' };
}
