import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applySnapConstraint, findSnapTarget } from '../src/canvas/snapping';
import type { SnapResult, ToolContext, ToolMouseEvent } from '../src/canvas/tools/types';
import { ArcTool } from '../src/canvas/tools/primitives/arc';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';

type XY = [number, number];

function scene(existing: XY[]) {
	const sketch = new SketchDocument();
	const viewport = new Viewport();
	viewport.zoom = 3;
	const points = existing.map(([x, y]) => sketch.addPoint({ x, y }));
	const tool = new ArcTool('center') as any;
	const snapAt = (screen: Vec2) =>
		findSnapTarget(sketch, viewport, screen, {
			activeTool: 'arc',
			isSnappingEnabled: true,
			isSnapModifierPressed: false,
			allowGrid: false,
			alignment: tool.getAlignmentMode(),
		});
	tool.activate({
		sketch,
		viewport,
		renderer: { clearPreviews() {} },
		lineType: 'solid',
		isSnappingEnabled: true,
		isSnapModifierPressed: false,
		requestRender() {},
		setTool() {},
		setCursor() {},
		showToast() {},
		findPointNear: () => null,
		applySnapConstraintIfNeeded: (id: string, snap: SnapResult | null) => applySnapConstraint(sketch, id, snap),
	} as unknown as ToolContext);
	const event = (x: number, y: number) => {
		const world = new Vec2(x, y);
		const screen = viewport.worldToScreen(world);
		const snap = snapAt(screen);
		return {
			raw: {},
			screen,
			client: screen,
			world,
			snap,
			effectiveWorld: snap?.worldPos ?? world,
			effectiveScreen: snap?.screenPos ?? screen,
		} as unknown as ToolMouseEvent;
	};
	/** Draws the arc and checks that it left everything else where it was. */
	function draw(center: XY, start: XY, end: XY, radius?: number) {
		const before = points.map(p => [p.x, p.y]);
		const click = (at: XY) => {
			tool.onMouseMove(event(...at));
			tool.onMouseDown(event(...at));
		};
		click(center);
		if (radius !== undefined) {
			tool.popup.setValue('radius', radius);
			tool.popup.setLocked('radius', true);
		}
		click(start);
		click(end);
		const arc = [...sketch.arcs.values()].at(-1)!;
		assert.deepEqual(
			points.map(p => [p.x, p.y]),
			before
		);
		assert.notEqual(sketch.solve().status, 'OVER_CONSTRAINED');
		const at = (id: string) => sketch.points.get(id)!;
		return { arc, center: at(arc.centerId), start: at(arc.startPointId), end: at(arc.endPointId) };
	}
	const near = (actual: { x: number; y: number }, [x, y]: XY) =>
		assert.ok(Math.hypot(actual.x - x, actual.y - y) < 1e-6, `${actual.x}, ${actual.y} is not ${x}, ${y}`);
	return { sketch, points, draw, near };
}

describe('End of a centerpoint arc on a vertex at another distance', () => {
	it('changes a radius that was not entered, moving the start along its ray', () => {
		const { points, draw, near } = scene([[11, 63]]);
		const { arc, center, start } = draw([11, 10], [61, 10], [11, 63]);
		assert.equal(arc.endPointId, points[0].id);
		near(center, [11, 10]);
		near(start, [64, 10]);
		assert.ok(Math.abs(arc.radius - 53) < 1e-6);
	});

	it('keeps an entered radius and moves the center', () => {
		const { points, draw, near } = scene([[20, 63]]);
		const { arc, center, start } = draw([11, 10], [61, 10], [20, 63], 50);
		assert.equal(arc.endPointId, points[0].id);
		near(start, [61, 10]);
		assert.ok(Math.abs(arc.radius - 50) < 1e-6);
		assert.ok(Math.abs(center.distanceTo(points[0]) - 50) < 1e-6);
		assert.ok(center.distanceTo(new Vec2(11, 10)) < 6);
	});

	it('moves the center if the start is a vertex too', () => {
		const { points, draw } = scene([
			[20, 63],
			[61, 18],
		]);
		const { arc, center } = draw([11, 10], [61, 18], [20, 63]);
		assert.deepEqual([arc.startPointId, arc.endPointId], [points[1].id, points[0].id]);
		assert.ok(Math.abs(center.distanceTo(points[0]) - center.distanceTo(points[1])) < 1e-6);
	});

	it('slides a center aligned with another point along the guide', () => {
		const { sketch, points, draw } = scene([
			[11, 63],
			[61, 18],
		]);
		const { arc, center } = draw([11, 10], [61, 18], [11, 63]);
		assert.deepEqual([arc.startPointId, arc.endPointId], [points[1].id, points[0].id]);
		assert.ok([...sketch.constraints.values()].some(c => c.type === 'vertical'));
		assert.ok(Math.abs(center.x - 11) < 1e-6);
	});

	it('does not attach the end if no point of the arc is free', () => {
		const { points, draw, near } = scene([
			[11, 63],
			[61, 10],
			[11, 10],
		]);
		const { arc, end } = draw([11, 10], [61, 10], [11, 63]);
		assert.notEqual(arc.endPointId, points[0].id);
		near(end, [11, 60]);
	});

	it('does not attach the end if the center is a vertex and the radius was entered', () => {
		const { points, draw, near } = scene([
			[11, 63],
			[11, 10],
		]);
		const { arc, end } = draw([11, 10], [61, 10], [11, 63], 50);
		assert.notEqual(arc.endPointId, points[0].id);
		near(end, [11, 60]);
	});

	it('does not attach the end if the entered radius cannot reach it', () => {
		const { points, draw } = scene([[-90, 10]]);
		const { arc } = draw([11, 10], [31, 10], [-90, 10], 20);
		assert.notEqual(arc.endPointId, points[0].id);
		assert.ok(Math.abs(arc.radius - 20) < 1e-6);
	});

	it('attaches to a vertex at the entered radius without moving anything', () => {
		const { points, draw, near } = scene([[11, 60]]);
		const { arc, center, start } = draw([11, 10], [61, 10], [11, 60], 50);
		assert.equal(arc.endPointId, points[0].id);
		near(center, [11, 10]);
		near(start, [61, 10]);
	});

	it('keeps the start on the line it was snapped to', () => {
		const { sketch, points, draw, near } = scene([
			[20, 63],
			[61, -20],
			[61, 40],
		]);
		sketch.addLine(points[1].id, points[2].id);
		const { arc, start } = draw([11, 10], [61, 14], [20, 63]);
		assert.equal(arc.endPointId, points[0].id);
		near(start, [61, 14]);
	});

	it('ends on a line without moving the line', () => {
		const { sketch, points, draw } = scene([
			[-20, 63],
			[40, 63],
		]);
		sketch.addLine(points[0].id, points[1].id);
		const { end } = draw([11, 10], [61, 10], [14, 63]);
		assert.ok(Math.abs(end.y - 63) < 1e-6);
		assert.ok([...sketch.constraints.values()].some(c => c.type === 'point_on_line'));
	});
});
