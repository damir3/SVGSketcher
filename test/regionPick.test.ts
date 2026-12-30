import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { RegionPick } from '../src/canvas/regionPick';
import { SelectTool } from '../src/canvas/tools/selection/select';
import { Viewport } from '../src/canvas/viewport';
import type { GeoCurve } from '../src/math/intersection';
import { findCurveRegions, findSketchRegions } from '../src/math/regions';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';

register('./helpers/rawSvgLoader.mjs', import.meta.url);
const { Sidebar } = await import('../src/ui/sidebar');

const at = (x: number, y: number) => new Vec2(x, y);
const near = (value: number, expected: number) =>
	assert.ok(Math.abs(value - expected) < 1e-6 * Math.max(1, expected), `${value} is not ${expected}`);

describe('the area of a region', () => {
	const circle = (id: string, x: number, radius: number) => ({ id, type: 'circle', center: at(x, 0), radius });
	const segment = (id: string, p1: Vec2, p2: Vec2) => ({ id, type: 'segment', p1, p2 });
	const areas = (...curves: object[]) =>
		findCurveRegions(curves as GeoCurve[])
			.map(({ area }) => area)
			.sort((a, b) => a - b);

	it('goes by the curves, and leaves out the holes', () => {
		near(areas(circle('a', 1e4, 10))[0], Math.PI * 100);
		const [hole, ring] = areas(circle('a', 0, 10), circle('b', 1, 5));
		near(hole, Math.PI * 25);
		near(ring, Math.PI * 75);
	});

	it('is exact for parts of circles and ellipses, on both sides of a cut', () => {
		const [small, large] = areas(circle('a', 0, 10), segment('b', at(-20, 6), at(20, 6)));
		near(small, 100 * Math.acos(0.6) - 48);
		near(large, Math.PI * 100 - small);
		const turned = {
			id: 'a',
			type: 'ellipse',
			center: at(3, 4),
			majorAxisPoint: at(15, 20),
			minorAxisPoint: at(-5, 10),
		};
		const halves = areas(turned, segment('b', at(-27, 4), at(33, 4)));
		assert.equal(halves.length, 2);
		for (const half of halves) near(half, (Math.PI * 20 * 10) / 2);
	});

	it('is exact within a spline', () => {
		const bezierSegments = [[at(0, 0), at(10, 20), at(30, 20), at(40, 0)]];
		// 3/20 of the cross products of its control points.
		near(areas({ id: 'a', type: 'spline', bezierSegments }, segment('b', at(40, 0), at(0, 0)))[0], 420);
	});
});

/** A plate with a hole, 40 × 30. */
function plate() {
	const sketch = new SketchDocument();
	const corners = [
		[0, 0],
		[40, 0],
		[40, 30],
		[0, 30],
	].map(([x, y]) => sketch.addPoint({ x, y }));
	const sides = corners.map(({ id }, index) => sketch.addLine(id, corners[(index + 1) % 4].id));
	const hole = sketch.addCircle(sketch.addPoint({ x: 30, y: 20 }).id, 5);
	return { sketch, corners, sides, hole };
}

describe('a region that was clicked', () => {
	it('follows its curves when they move away from where the click was', () => {
		const { sketch, corners, hole } = plate();
		const pick = new RegionPick();
		let changes = 0;
		pick.onChange = () => changes++;
		pick.pick(at(1, 1), findSketchRegions(sketch));
		near(pick.region!.area, 1200 - Math.PI * 25);

		// The left side goes past the place of the click.
		corners[0].x = corners[3].x = 10;
		pick.follow(findSketchRegions(sketch));
		near(pick.region!.area, 900 - Math.PI * 25);

		sketch.removeEntity(hole.id);
		pick.follow(findSketchRegions(sketch));
		near(pick.region!.area, 900);
		assert.equal(changes, 3);
	});

	it('is the part around the click when the region is cut in two, and none when it opens', () => {
		const { sketch, sides, hole } = plate();
		sketch.removeEntity(hole.id);
		const pick = new RegionPick();
		pick.pick(at(35, 5), findSketchRegions(sketch));
		const [top, bottom] = [sketch.addPoint({ x: 25, y: 35 }), sketch.addPoint({ x: 25, y: -5 })];
		sketch.addLine(top.id, bottom.id);
		pick.follow(findSketchRegions(sketch));
		near(pick.region!.area, 15 * 30);
		sketch.removeEntity(sides[1].id);
		pick.follow(findSketchRegions(sketch));
		assert.equal(pick.region, null);
	});

	it('is taken by a click, and not by a drag, with Shift, or with something selected', () => {
		const { sketch, sides } = plate();
		const viewport = new Viewport(800, 600);
		const regionPick = new RegionPick();
		let visible = true;
		const click = (from: Vec2, to = from, shiftKey = false) => {
			const host: any = {
				sketch,
				viewport,
				regionPick,
				activeTool: 'select',
				renderer: { clearPreviews() {}, getVisibleRegions: () => (visible ? findSketchRegions(sketch) : []) },
				getScreenPos: () => viewport.worldToScreen(to),
				finishBoxSelection() {},
				render() {},
			};
			SelectTool['beginBoxSelection'](host, viewport.worldToScreen(from), shiftKey);
			SelectTool.handleMouseUp(host, { shiftKey } as MouseEvent);
			return regionPick.region?.area;
		};
		near(click(at(5, 5))!, 1200 - Math.PI * 25);
		near(click(at(30, 20))!, Math.PI * 25);
		assert.equal(click(at(5, 5), at(30, 20)), undefined);
		assert.equal(click(at(5, 5), at(5, 5), true), undefined);
		assert.ok(click(at(5, 5)));
		assert.equal(click(at(100, 100)), undefined);
		visible = false;
		assert.equal(click(at(5, 5)), undefined);
		visible = true;
		sketch.selectEntity(sides[0].id, 'line', false);
		assert.equal(click(at(5, 5)), undefined);
	});

	it('shows its area in the inspector while nothing is selected', () => {
		const { sketch, sides } = plate();
		const container: any = {
			innerHTML: '',
			contains: () => false,
			querySelector: () => null,
			querySelectorAll: () => [],
		};
		const regionPick = new RegionPick();
		const sidebar = new Sidebar(container, sketch, { activeTool: 'select', regionPick } as any);
		assert.doesNotMatch(container.innerHTML, /Area/);
		regionPick.pick(at(5, 5), findSketchRegions(sketch));
		sidebar.render();
		assert.match(container.innerHTML, /Area:<\/span> <strong>1121\.46 mm²/);
		assert.match(container.innerHTML, /Holes:<\/span> <strong>1</);
		sketch.selectEntity(sides[0].id, 'line', false);
		assert.doesNotMatch(container.innerHTML, /Area/);
	});
});
