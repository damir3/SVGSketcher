import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LineBadgeLayout } from '../src/canvas/lineBadges';
import { LineTool } from '../src/canvas/tools/primitives/line';
import { commonTangents } from '../src/canvas/lineTangentSnap';
import type { ToolContext, ToolMouseEvent } from '../src/canvas/tools/types';
import {
	applyAutoOrientation,
	applySnapConstraint,
	computeAxisSnappedWorldPos,
	findSnapTarget,
} from '../src/canvas/snapping';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import type { GeoCircle } from '../src/math/intersection';

function scene() {
	const sketch = new SketchDocument();
	const viewport = new Viewport();
	viewport.zoom = 3;
	const pt = (x: number, y: number) => sketch.addPoint({ x, y }, true);
	const center = pt(40, 40);
	const tool = new LineTool();
	const flags = { isSnappingEnabled: true, isSnapModifierPressed: false };
	const ctx = {
		sketch,
		viewport,
		lineType: 'solid',
		get isSnappingEnabled() {
			return flags.isSnappingEnabled;
		},
		get isSnapModifierPressed() {
			return flags.isSnapModifierPressed;
		},
		renderer: { clearPreviews() {} },
		setCursor() {},
		requestRender() {},
		applySnapConstraintIfNeeded: (id: string, snap: ToolMouseEvent['snap']) => applySnapConstraint(sketch, id, snap),
		applyAutoOrientationConstraint: (a: string, b: string) => applyAutoOrientation(sketch, a, b),
		getAxisSnappedWorldPos: (a: Vec2, b: Vec2, snap: ToolMouseEvent['snap']) =>
			computeAxisSnappedWorldPos(a, b, snap, flags.isSnapModifierPressed),
	} as ToolContext;
	tool.activate(ctx);
	const event = (x: number, y: number) => {
		const world = new Vec2(x, y);
		const screen = viewport.worldToScreen(world);
		const snap = findSnapTarget(sketch, viewport, screen, { activeTool: 'line', ...flags });
		return { raw: { preventDefault() {} }, world, screen, client: screen, snap } as ToolMouseEvent;
	};
	const click = (x: number, y: number) => tool.onMouseDown(event(x, y));
	const constraints = () => [...sketch.constraints.values()].map(c => c.type).sort();
	return { sketch, viewport, center, pt, tool, click, event, flags, constraints };
}

function checkContacts(sketch: SketchDocument, firstId: string, secondId: string, side: number, internal: boolean) {
	const [line] = sketch.lines.values();
	const a = sketch.points.get(line.p1Id)!;
	const b = sketch.points.get(line.p2Id)!;
	const direction = b.clone().sub(a).normalize();
	for (const [id, point, sign] of [
		[firstId, a, side],
		[secondId, b, internal ? -side : side],
	] as const) {
		const circle = sketch.circles.get(id)!;
		const radial = point.clone().sub(sketch.points.get(circle.centerId)!);
		assert.equal(Math.sign(radial.y), sign);
		assert.ok(Math.abs(radial.length() - circle.radius) < 1e-5);
		assert.ok(Math.abs(radial.dot(direction)) < 1e-5);
	}
	assert.equal(sketch.lastSolverResult?.degreesOfFreedom, 0);
}

for (const internal of [false, true]) {
	for (const side of [1, -1]) {
		test(`common ${internal ? 'internal' : 'external'} tangent, side ${side}, follows both radii after undo, redo and SVG`, () => {
			const { sketch, center, pt, click, tool, event, constraints } = scene();
			const first = sketch.addCircle(center.id, 20);
			const second = sketch.addCircle(pt(90, 40).id, 10);
			const r1 = sketch.addRadiusConstraint(first.id, 20, 'radius')!;
			const r2 = sketch.addRadiusConstraint(second.id, 10, 'radius')!;
			const before = sketch.takeSnapshot();
			click(40, 40 + side * 20);
			const target = internal ? event(84.6, 40 - side * 8) : event(92.5, 40 + side * 10);
			tool.onMouseMove(target);
			assert.equal(tool.popup.getNumericValue('length'), internal ? 40 : 49);
			assert.equal(tool.popup.getNumericValue('angle'), (internal ? -36.9 : -11.5) * side);
			assert.deepEqual(sketch.takeSnapshot(), before);
			if (side === 1) tool.onMouseDown(target);
			else tool.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
			assert.equal(tool.popup.isOpen(), false);
			assert.deepEqual(constraints(), [
				'point_on_circle',
				'point_on_circle',
				'radius',
				'radius',
				'tangent_line_circle',
				'tangent_line_circle',
			]);
			checkContacts(sketch, first.id, second.id, side, internal);
			assert.ok(sketch.undo());
			assert.deepEqual(sketch.takeSnapshot(), before);
			assert.ok(sketch.redo());
			const restored = new SketchDocument();
			assert.ok(restored.importSVG(sketch.exportSVG()).success);
			assert.ok(restored.updateDimensionalConstraint(r1.id, 25));
			assert.ok(restored.updateDimensionalConstraint(r2.id, 12));
			checkContacts(restored, first.id, second.id, side, internal);
		});
	}
}

test('point and tangent badges remain distinct at both ends of all four tangents', () => {
	for (const side of [1, -1]) {
		for (const internal of [true, false]) {
			const { sketch, center, viewport, pt, click } = scene();
			sketch.addCircle(center.id, 20);
			sketch.addCircle(pt(90, 40).id, 10);
			click(40, 40 + side * 20);
			if (internal) click(84, 40 - side * 8);
			else click(92, 40 + side * 10);
			const badges: Vec2[] = [];
			const lineBadges = new LineBadgeLayout(sketch, viewport);
			for (const c of sketch.constraints.values()) {
				c.render?.({ sketch, viewport, lineBadges, renderBadge: (_id: string, pos: Vec2) => badges.push(pos) });
			}
			assert.equal(badges.length, 4);
			for (const [i, badge] of badges.entries()) {
				for (const other of badges.slice(0, i)) {
					assert.ok(Math.max(Math.abs(other.x - badge.x), Math.abs(other.y - badge.y)) >= 18);
				}
			}
		}
	}
});

test('aligned quadrants produce a common tangent that can tilt when one radius changes', () => {
	const { sketch, center, pt, click, constraints } = scene();
	const first = sketch.addCircle(center.id, 20);
	const second = sketch.addCircle(pt(90, 40).id, 20);
	const r1 = sketch.addRadiusConstraint(first.id, 20, 'radius')!;
	sketch.addRadiusConstraint(second.id, 20, 'radius');
	click(40, 60);
	click(90, 60);
	assert.equal(constraints().length, 6);
	checkContacts(sketch, first.id, second.id, 1, false);
	assert.ok(sketch.updateDimensionalConstraint(r1.id, 25));
	checkContacts(sketch, first.id, second.id, 1, false);
});

test('common tangent candidates exclude zero length, nested and concentric cases and clip both arcs', () => {
	const first: GeoCircle = { type: 'circle', id: 'a', centerId: 'c1', center: new Vec2(0, 0), radius: 20 };
	const second: GeoCircle = { ...first, id: 'b', centerId: 'c2', center: new Vec2(50, 0), radius: 10 };
	for (const [d, count] of [
		[50, 4],
		[30, 2],
		[20, 2],
		[10, 0],
		[5, 0],
		[0, 0],
	]) {
		assert.equal(commonTangents(first, { ...second, center: new Vec2(d, 0) }).length, count);
	}
	assert.equal(commonTangents(first, { ...first, id: 'other' }).length, 0);
	const upper = (circle: GeoCircle) => ({
		...circle,
		type: 'arc' as const,
		startPointId: 'p1',
		endPointId: 'p2',
		clockwise: false,
		start: circle.center.clone().add(new Vec2(circle.radius, 0)),
		end: circle.center.clone().sub(new Vec2(circle.radius, 0)),
	});
	const [outer] = commonTangents(upper(first), upper(second));
	assert.ok(outer.start.y > 0 && outer.end.y > 0);
	assert.equal(commonTangents(upper(first), upper(second)).length, 1);
	const inner = commonTangents(upper(first), { ...upper(second), clockwise: true });
	assert.equal(inner.length, 1);
	assert.ok(inner[0].start.y > 0 && inner[0].end.y < 0);
});

test('leaving a common tangent preview restores the original start, and cancel leaves the sketch untouched', () => {
	const { sketch, center, pt, click, tool, event } = scene();
	sketch.addCircle(center.id, 20);
	sketch.addCircle(pt(90, 40).id, 10);
	const initial = sketch.takeSnapshot();
	click(40, 60);
	tool.onMouseMove(event(84, 32));
	assert.equal(tool.popup.getNumericValue('length'), 40);
	tool.onMouseMove(event(40, 80));
	assert.equal(tool.popup.getNumericValue('length'), 20);
	tool.cancel();
	assert.deepEqual(sketch.takeSnapshot(), initial);
});

test('common tangents respect existing vertices, explicit dimensions and snapping controls', () => {
	for (const mode of ['vertex', 'angle', 'length', 'modifier', 'disabled', 'opposite side']) {
		const { sketch, center, pt, click, tool, flags, constraints } = scene();
		sketch.addCircle(center.id, 20);
		sketch.addCircle(pt(90, 40).id, 10);
		const existing = mode === 'vertex' ? pt(40, 60) : null;
		click(40, mode === 'opposite side' ? 20 : 60);
		if (mode === 'angle' || mode === 'length') {
			tool.popup.setValue(mode, mode === 'angle' ? -37 : 35);
			tool.popup.setLocked(mode, true, true);
		}
		flags.isSnapModifierPressed = mode === 'modifier';
		flags.isSnappingEnabled = mode !== 'disabled';
		click(84, 32);
		// Snapping only switches the grid and alignment guides.
		assert.equal(constraints().filter(t => t === 'tangent_line_circle').length === 2, mode === 'disabled', mode);
		if (existing) {
			assert.equal([...sketch.lines.values()][0].p1Id, existing.id);
			assert.equal(existing.x, 40);
			assert.equal(existing.y, 60);
		}
	}
});

for (const sign of [1, -1]) {
	test(`nearest tangent from an external point, branch ${sign}, follows radius edits after undo, redo and SVG`, () => {
		const { sketch, center, pt, click, tool, event } = scene();
		const circle = sketch.addCircle(center.id, 30);
		const radius = sketch.addRadiusConstraint(circle.id, 30, 'radius')!;
		const start = pt(90, 40);
		sketch.clearHistory();
		click(start.x, start.y);
		tool.onMouseMove(event(59, 40 + 24 * sign));
		assert.equal(tool.popup.getNumericValue('length'), 40);
		click(59, 40 + 24 * sign);
		assert.equal(tool.popup.isOpen(), false);
		const [line] = sketch.lines.values();
		assert.equal(line.p1Id, start.id);
		assert.ok(sketch.points.get(line.p2Id)!.distanceTo({ x: 58, y: 40 + 24 * sign }) < 1e-7);
		assert.equal(sketch.lastSolverResult?.degreesOfFreedom, 0);
		assert.ok(sketch.undo());
		assert.equal(sketch.lines.size, 0);
		assert.equal(sketch.constraints.size, 1);
		assert.ok(sketch.redo());
		const copy = new SketchDocument();
		assert.ok(copy.importSVG(sketch.exportSVG()).success);
		assert.ok(copy.updateDimensionalConstraint(radius.id, 35));
		const end = copy.points.get(line.p2Id)!;
		assert.ok(end.distanceTo({ x: 64.5, y: 40 + sign * Math.sqrt(35 ** 2 - 24.5 ** 2) }) < 1e-6);
		assert.equal(copy.lastSolverResult?.degreesOfFreedom, 0);
	});

	test(`tangent from an existing point on a circle keeps a typed length and direction ${sign}`, () => {
		const { sketch, center, click, tool, event, constraints } = scene();
		const circle = sketch.addCircle(center.id, 30);
		const radius = sketch.addRadiusConstraint(circle.id, 30, 'radius')!;
		const p = sketch.addPoint({ x: 58, y: 64 });
		sketch.addPointOnCircleConstraint(p.id, circle.id);
		click(58, 64);
		tool.onMouseMove(event(58 + 32 * sign, 64 - 24 * sign + 0.3));
		tool.popup.setValue('length', '10 + 15');
		tool.popup.setLocked('length', true, true);
		tool.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
		tool.cancel();
		const [line] = sketch.lines.values();
		assert.equal(line.p1Id, p.id);
		assert.equal(constraints().filter(type => type === 'point_on_circle').length, 1);
		assert.ok(constraints().includes('tangent_line_circle'));
		assert.equal(sketch.getDistanceConstraint(p.id, line.p2Id)?.expression, '10 + 15');
		assert.ok(sketch.points.get(line.p2Id)!.distanceTo({ x: 58 + 20 * sign, y: 64 - 15 * sign }) < 1e-6);
		assert.ok(sketch.updateDimensionalConstraint(radius.id, 35));
		const a = sketch.points.get(line.p1Id)!;
		const b = sketch.points.get(line.p2Id)!;
		assert.ok(Math.abs(a.distanceTo(b) - 25) < 1e-6);
		assert.ok(Math.abs(a.clone().sub(center).dot(b.clone().sub(a))) < 1e-5);
		assert.equal(sketch.lastSolverResult?.degreesOfFreedom, 1);
	});
}

test('a fresh quadrant start creates exactly one contact, with no competing vertical constraint', () => {
	const { sketch, center, click, constraints } = scene();
	sketch.addCircle(center.id, 30);
	click(70, 40);
	click(70.4, 80);
	assert.deepEqual(constraints(), ['horizontal', 'point_on_circle', 'tangent_line_circle']);
	const [line] = sketch.lines.values();
	assert.equal(sketch.points.get(line.p2Id)!.x, 70);
});

test('an arc endpoint is already on the arc and needs only tangency', () => {
	const { sketch, center, pt, click, constraints } = scene();
	const start = pt(58, 64);
	sketch.addArc(center.id, start.id, pt(10, 40).id, 30, false);
	click(58, 64);
	click(90.2, 40);
	assert.deepEqual(constraints(), ['arc_endpoints', 'tangent_line_circle']);
	assert.equal([...sketch.lines.values()][0].p1Id, start.id);
});

test('a short tangent starting on the arc escapes the ordinary curve snap band', () => {
	const { sketch, center, pt, click, event, constraints } = scene();
	sketch.addArc(center.id, pt(70, 40).id, pt(40, 70).id, 30, false);
	click(58, 64);
	const target = event(54, 67);
	assert.equal(target.snap?.type, 'circle');
	assert.equal(target.snap?.feature, undefined);
	click(54, 67);
	const [line] = sketch.lines.values();
	assert.ok(sketch.points.get(line.p2Id)!.distanceTo({ x: 54, y: 67 }) < 1e-6);
	assert.deepEqual(constraints(), ['arc_endpoints', 'point_on_circle', 'tangent_line_circle']);
});

test('removing the endpoint contact lets the endpoint slide along the tangent', () => {
	const { sketch, center, pt, click } = scene();
	const circle = sketch.addCircle(center.id, 30);
	sketch.addRadiusConstraint(circle.id, 30, 'radius');
	pt(90, 40);
	click(90, 40);
	click(58, 64);
	const contact = [...sketch.constraints.values()].find(c => c.type === 'point_on_circle')!;
	sketch.removeConstraint(contact.id);
	const [line] = sketch.lines.values();
	const end = sketch.points.get(line.p2Id)!;
	end.x = 50;
	end.y = 70;
	sketch.solve();
	assert.equal(sketch.lastSolverResult?.degreesOfFreedom, 1);
	assert.ok(end.distanceTo({ x: 50, y: 70 }) < 1e-6);
});

test('an incoming tangent must lie on the chosen arc sweep', () => {
	for (const clockwise of [true, false]) {
		for (const sign of [-1, 1]) {
			const { sketch, center, pt, click, constraints } = scene();
			sketch.addArc(center.id, pt(70, 40).id, pt(40, 70).id, 30, clockwise);
			click(90, 40);
			click(58, 40 + 24 * sign);
			assert.equal(constraints().includes('tangent_line_circle'), clockwise === sign < 0);
		}
	}
});

test('interior points, distant cursor positions and explicit overrides do not create a tangent', () => {
	for (const mode of ['inside', 'outside tolerance', 'vertex', 'modifier', 'disabled', 'angle', 'length']) {
		const { sketch, center, pt, tool, click, flags, constraints } = scene();
		sketch.addCircle(center.id, 30);
		if (mode === 'vertex') pt(58, 64);
		click(mode === 'inside' ? 45 : 90, 40);
		if (mode === 'angle' || mode === 'length') {
			tool.popup.setValue(mode, mode === 'angle' ? 140 : 30);
			tool.popup.setLocked(mode, true, true);
		}
		flags.isSnapModifierPressed = mode === 'modifier';
		flags.isSnappingEnabled = mode !== 'disabled';
		click(mode === 'outside tolerance' ? 63 : 58, mode === 'outside tolerance' ? 60 : 64);
		assert.equal(constraints().includes('tangent_line_circle'), mode === 'disabled', mode);
	}
});
