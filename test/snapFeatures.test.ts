import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SketchDocument } from '../src/model/sketch';
import { Vec2 } from '../src/math/vector';
import { Viewport } from '../src/canvas/viewport';
import { applySnapConstraint, findSnapTarget } from '../src/canvas/snapping';
import { PointTool } from '../src/canvas/tools/primitives/point';
import type { SnapResult, ToolContext, ToolMouseEvent } from '../src/canvas/tools/types';

const options = { activeTool: 'point', isSnappingEnabled: true, isSnapModifierPressed: false } as const;
function scene() {
	const sketch = new SketchDocument();
	const view = new Viewport();
	view.zoom = 4;
	const pt = (x: number, y: number) => sketch.addPoint({ x, y }, true);
	const snap = (x: number, y: number, overrides: Partial<Parameters<typeof findSnapTarget>[3]> = {}) =>
		findSnapTarget(sketch, view, view.worldToScreen({ x, y }), { ...options, ...overrides });
	function place(target: SnapResult | null) {
		assert.ok(target?.feature);
		const tool = new PointTool();
		tool.activate({
			sketch,
			requestRender() {},
			setCursor() {},
			applySnapConstraintIfNeeded: (id: string, s: SnapResult | null) => applySnapConstraint(sketch, id, s),
		} as ToolContext);
		tool.onMouseDown({ snap: target, world: target.worldPos } as ToolMouseEvent);
		const p = [...sketch.points.values()].at(-1)!;
		assert.equal(sketch.lastSolverResult?.status, 'CONVERGED');
		return p;
	}
	return { sketch, view, pt, snap, place };
}

test('midpoint wins over grid and follows a moving endpoint even with grid snaps suppressed', () => {
	const { sketch, pt, snap, place } = scene();
	const a = pt(-10, 2),
		b = pt(50, 32);
	sketch.addLine(a.id, b.id);
	const target = snap(20.5, 17.5, { allowGrid: false });
	assert.equal(target?.feature?.kind, 'midpoint');
	assert.deepEqual(target?.worldPos, new Vec2(20, 17));
	assert.equal(snap(20.5, 17.5)?.feature?.kind, 'midpoint');
	assert.equal(snap(20, 17, { isSnapModifierPressed: true }), null);
	assert.equal(snap(20.5, 17.5, { isSnappingEnabled: false })?.feature?.kind, 'midpoint');
	assert.equal(snap(20, 17, { excludePointId: b.id })?.feature, undefined);
	const point = place(target);
	assert.equal(snap(20, 17)?.type, 'point');
	b.x += 20;
	sketch.solve();
	assert.ok(point.distanceTo({ x: 30, y: 17 }) < 1e-5);
	assert.equal([...sketch.constraints.values()][0].type, 'midpoint');
});

for (const clockwise of [true, false])
	test('arc midpoint bisects the chosen sweep clockwise=' + clockwise, () => {
		const { sketch, pt, snap, place } = scene();
		const center = pt(50, 50),
			start = pt(80, 50),
			end = pt(50, 80);
		sketch.addArc(center.id, start.id, end.id, 30, clockwise);
		const m = 50 + ((clockwise ? -1 : 1) * 30) / Math.sqrt(2);
		const target = snap(m + 0.25, m);
		assert.equal(target?.feature?.kind, 'midpoint');
		const point = place(target);
		assert.ok(point.distanceTo({ x: m, y: m }) < 1e-5);
		end.x = 35;
		end.y = 50 + 15 * Math.sqrt(3);
		sketch.solve();
		assert.ok(Math.abs(point.distanceTo(start) - point.distanceTo(end)) < 1e-5);
		assert.ok(Math.abs(point.distanceTo(center) - 30) < 1e-5);
		assert.equal(point.x < 50, clockwise);
	});

test('intersection beats a coincident midpoint, follows both lines and survives undo, redo and SVG', () => {
	const { sketch, pt, snap, place } = scene();
	const a = pt(10, 40),
		b = pt(90, 40),
		c = pt(50, 15),
		d = pt(50, 65);
	sketch.addLine(a.id, b.id);
	sketch.addLine(c.id, d.id);
	const target = snap(51, 41);
	assert.equal(target?.feature?.kind, 'intersection');
	assert.deepEqual(target.worldPos, new Vec2(50, 40));
	sketch.clearHistory();
	const point = place(target);
	assert.equal(sketch.constraints.size, 2);
	assert.ok(sketch.undo());
	assert.equal(sketch.points.has(point.id), false);
	assert.equal(sketch.constraints.size, 0);
	assert.ok(sketch.redo());
	const copy = new SketchDocument();
	assert.ok(copy.importSVG(sketch.exportSVG()).success);
	for (const id of [a.id, b.id]) copy.points.get(id)!.y = 45;
	for (const id of [c.id, d.id]) copy.points.get(id)!.x = 57;
	copy.solve();
	assert.ok(copy.points.get(point.id)!.distanceTo({ x: 57, y: 45 }) < 1e-5);
});

test('line and circle intersection uses the nearer solution and follows radius edits', () => {
	const { sketch, pt, snap, place } = scene();
	const center = pt(50, 50),
		circle = sketch.addCircle(center.id, 25);
	const radius = sketch.addRadiusConstraint(circle.id, 25, 'radius')!;
	sketch.addLine(pt(0, 65).id, pt(100, 65).id);
	const target = snap(29, 65.5);
	assert.equal(target?.feature?.kind, 'intersection');
	const p = place(target);
	assert.ok(p.distanceTo({ x: 30, y: 65 }) < 1e-5);
	assert.ok(sketch.updateDimensionalConstraint(radius.id, 30));
	assert.ok(p.distanceTo({ x: 50 - Math.sqrt(675), y: 65 }) < 1e-5);
});

test('intersection follows a line sliding along a fit spline', () => {
	const { sketch, pt, snap, place } = scene();
	const a = pt(42, -10),
		b = pt(42, 70);
	sketch.addLine(a.id, b.id);
	sketch.addFitSpline([pt(10, 20).id, pt(90, 40).id]);
	const target = snap(42, 28);
	assert.equal(target?.feature?.kind, 'intersection');
	const p = place(target);
	a.x = b.x = 54;
	sketch.solve();
	assert.ok(p.distanceTo({ x: 54, y: 31 }) < 1e-5);
});

test('a conflicting intersection leaves neither constraint behind', () => {
	const { sketch, pt, snap } = scene();
	sketch.addLine(pt(10, 40).id, pt(90, 40).id);
	sketch.addLine(pt(50, 15).id, pt(50, 65).id);
	const fixed = pt(50, 42);
	const target = snap(50, 40, { excludePointId: fixed.id });
	assert.equal(target?.feature?.kind, 'intersection');
	applySnapConstraint(sketch, fixed.id, target);
	assert.equal(sketch.constraints.size, 0);
	assert.equal(fixed.y, 42);
});

test('circular quadrants scale with the radius and use a constant screen tolerance', () => {
	const { sketch, view, pt, snap, place } = scene();
	const center = pt(40, 50),
		circle = sketch.addCircle(center.id, 20);
	const radius = sketch.addRadiusConstraint(circle.id, 20, 'radius')!;
	for (const zoom of [1, 4, 12]) {
		view.zoom = zoom;
		assert.equal(snap(60, 50 + 6 / zoom)?.feature?.kind, 'quadrant');
		assert.equal(snap(60, 50 + 9 / zoom)?.feature, undefined);
	}
	const right = place(snap(60, 50)),
		bottom = place(snap(40, 30));
	assert.ok(sketch.updateDimensionalConstraint(radius.id, 25));
	assert.ok(right.distanceTo({ x: 65, y: 50 }) < 1e-5);
	assert.ok(bottom.distanceTo({ x: 40, y: 25 }) < 1e-5);
});

test('rotated ellipse uses both existing axis vertices and mirrored quadrants', () => {
	const { sketch, pt, snap, place } = scene();
	const center = pt(50, 50),
		major = pt(74, 68),
		minor = pt(41, 62);
	sketch.addEllipse(center.id, major.id, minor.id);
	assert.equal(snap(74, 68)?.id, major.id);
	assert.equal(snap(41, 62)?.feature?.kind, 'quadrant');
	const opposite = place(snap(26, 32)),
		other = place(snap(59, 38));
	major.x = 80;
	major.y = 50;
	minor.x = 50;
	minor.y = 65;
	sketch.solve();
	assert.ok(opposite.distanceTo({ x: 20, y: 50 }) < 1e-5);
	assert.ok(other.distanceTo({ x: 50, y: 35 }) < 1e-5);
});

test('axis controls outside an elliptical arc remain plain vertices', () => {
	const { sketch, pt, snap } = scene();
	const major = pt(80, 50),
		minor = pt(50, 70);
	sketch.addEllipticalArc(pt(50, 50).id, major.id, minor.id, pt(68, 66).id, pt(32, 34).id);
	assert.equal(snap(80, 50)?.id, major.id);
	assert.equal(snap(80, 50)?.feature, undefined);
	assert.equal(snap(50, 70)?.feature?.kind, 'quadrant');
	assert.equal(snap(20, 50)?.feature?.kind, 'quadrant');
	assert.equal(snap(50, 30)?.feature, undefined);
});

test('arc snaps exclude the complementary sweep and line extensions', () => {
	const { sketch, pt, snap } = scene();
	sketch.addArc(pt(50, 50).id, pt(80, 50).id, pt(50, 80).id, 30, false);
	sketch.addLine(pt(10, 50).id, pt(30, 50).id);
	assert.equal(snap(20, 50)?.feature?.kind, 'midpoint');
	assert.equal(snap(50, 20)?.feature, undefined);
	sketch.addLine(pt(60, 58).id, pt(60, 68).id);
	assert.equal(snap(60, 50 + Math.sqrt(800))?.feature, undefined);
});
