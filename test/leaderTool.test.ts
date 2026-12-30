import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LeaderTool } from '../src/canvas/tools';
import { findHoverTarget } from '../src/canvas/tools/hoverTarget';
import {
	findArcNear,
	findCircleNear,
	findConstraintNear,
	findLineNear,
	findPointNear,
	findSplineNear,
} from '../src/canvas/hitTesting';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { LeaderConstraint } from '../src/solver/constraints';

function setup() {
	const sketch = new SketchDocument();
	const viewport = new Viewport(800, 600);
	const tool = new LeaderTool();
	const ctx: any = {
		sketch,
		viewport,
		svg: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
		renderer: { clearPreviews: () => {} },
		requestRender: () => {},
		setCursor: () => {},
		showToast: () => {},
		findPointNear: (screen: Vec2) => findPointNear(sketch, viewport, screen),
		findLineNear: (screen: Vec2) => findLineNear(sketch, viewport, screen, 'leader'),
		findCircleNear: (screen: Vec2) => findCircleNear(sketch, viewport, screen),
		findArcNear: (screen: Vec2) => findArcNear(sketch, viewport, screen),
		findSplineNear: (screen: Vec2) => findSplineNear(sketch, viewport, screen),
		findConstraintNear: (screen: Vec2) => findConstraintNear(sketch, viewport, screen),
	};
	tool.activate(ctx);
	let prevented = 0;
	const click = (x: number, y: number) => {
		const world = new Vec2(x, y);
		tool.onMouseDown({
			world,
			screen: viewport.worldToScreen(world),
			raw: { preventDefault: () => prevented++ },
		} as any);
	};
	const leaders = () =>
		[...sketch.constraints.values()].filter((each): each is LeaderConstraint => each instanceof LeaderConstraint);
	const point = (x: number, y: number) => sketch.addPoint({ x, y }).id;
	return { sketch, viewport, tool, ctx, click, leaders, point, prevented: () => prevented };
}
const near = (actual: { x: number; y: number }, x: number, y: number) =>
	assert.ok(Math.hypot(actual.x - x, actual.y - y) < 1e-6, `${actual.x}, ${actual.y}`);

describe('LeaderTool', () => {
	it('takes a curve, a place and a text, as one step to undo', () => {
		const { sketch, tool, click, leaders, point } = setup();
		const line = sketch.addLine(point(0, 0), point(40, 0));
		click(10, 0.5);
		assert.ok(tool.isBusy());
		assert.ok(!tool.popup.isOpen());
		click(20, 15);
		assert.ok(tool.popup.isOpen());
		assert.equal(leaders().length, 0, 'Nothing is in the sketch before there is a text');
		tool.popup.updateValues({ text: ' 5×45° ', below: '2 chamfers' });
		tool.popup.onCommit!();
		const [leader] = leaders();
		assert.deepEqual([leader.targetId, leader.text, leader.below], [line.id, '5×45°', '2 chamfers']);
		near(leader.getTip(sketch)!, 10, 0);
		near(leader.offset, 10, 15);
		assert.ok(!tool.isBusy());
		assert.ok(!tool.popup.isOpen());
		sketch.undo();
		assert.equal(leaders().length, 0);
		assert.equal(sketch.lines.size, 1);
	});

	it('stays when moving it is undone', () => {
		const { sketch, viewport, tool, click, leaders, point } = setup();
		sketch.addLine(point(0, 0), point(40, 0));
		click(10, 0);
		click(20, 15);
		tool.popup.updateValues({ text: 'A' });
		tool.commit();
		const before = sketch.takeSnapshot();
		leaders()[0].moveLabelTo(viewport.worldToScreen(new Vec2(30, 30)), sketch, viewport);
		sketch.pushSnapshot(before);
		sketch.undo();
		near(leaders()[0].offset, 10, 15);
		sketch.undo();
		assert.equal(leaders().length, 0);
		assert.equal(sketch.lines.size, 1);
	});

	it('needs a text, and until then a click moves its place', () => {
		const { sketch, tool, click, leaders, point, prevented } = setup();
		sketch.addCircle(point(0, 0), 20);
		click(20, 0);
		click(30, 10);
		tool.popup.onCommit!();
		assert.equal(leaders().length, 0);
		assert.ok(tool.popup.isOpen());
		click(40, 20);
		assert.equal(prevented(), 1, 'The field keeps the focus');
		tool.popup.updateValues({ text: 'Ream' });
		click(-30, -30);
		const [leader] = leaders();
		near(leader.getTip(sketch)!.clone().add(leader.offset), 40, 20);
		assert.equal(leader.below, undefined);
		assert.ok(!tool.isBusy());
	});

	it('goes to a point, and starts anew with empty fields', () => {
		const { sketch, tool, click, leaders, point } = setup();
		const id = point(5, 5);
		for (const text of ['A', 'B']) {
			click(5, 5);
			click(15, 15);
			assert.equal(tool.popup.getStringValue('text'), '');
			tool.popup.updateValues({ text, below: 'x' });
			tool.commit();
		}
		assert.deepEqual(
			leaders().map(({ targetId, text }) => [targetId, text]),
			[
				[id, 'A'],
				[id, 'B'],
			]
		);
	});

	it('finds the curve under a center mark, and nothing in an empty place or on the axes', () => {
		const { sketch, ctx, tool, click, point } = setup();
		const circle = sketch.addCircle(point(30, 30), 10);
		sketch.setCenterMark(circle.id, true);
		const mark = [...sketch.constraints.values()].find(({ type }) => type === 'center_mark')!;
		const target = {
			closest: () => ({ getAttribute: (name: string) => (name === 'data-id' ? mark.id : 'constraint') }),
		};
		const screen = ctx.viewport.worldToScreen(new Vec2(40, 30));
		assert.equal(findHoverTarget(ctx, screen, target as any)?.id, mark.id);
		assert.equal(findHoverTarget(ctx, screen, target as any, tool.getHoverTargetOptions())?.id, circle.id);
		click(-50, 0);
		click(0, 0);
		assert.ok(!tool.isBusy());
		click(40, 30);
		assert.ok(tool.isBusy());
	});

	it('is dropped by Escape, by another tool, and when its curve goes', () => {
		const { sketch, tool, click, leaders, point } = setup();
		const line = sketch.addLine(point(0, 0), point(40, 0));
		click(10, 0);
		click(20, 15);
		tool.popup.updateValues({ text: 'A' });
		tool.popup.onCancel!();
		assert.ok(!tool.isBusy());
		click(10, 0);
		assert.ok(!tool.shouldExitOnUndo(sketch));
		sketch.removeEntity(line.id);
		assert.ok(tool.shouldExitOnUndo(sketch));
		tool.deactivate();
		assert.ok(!tool.isBusy());
		assert.equal(leaders().length, 0);
	});
});
