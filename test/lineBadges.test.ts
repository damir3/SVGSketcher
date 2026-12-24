import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LineBadgeLayout } from '../src/canvas/lineBadges';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { MidpointConstraint, PointOnLineConstraint, type ConstraintRenderContext } from '../src/solver/constraints';

for (const [x, y] of [
	[100, 0],
	[-100, 0],
	[0, 100],
	[0, -100],
	[100, 100],
	[-80, 60],
]) {
	test(`line badges stay on the left normal toward (${x}, ${y})`, () => {
		const sketch = new SketchDocument();
		const a = sketch.addPoint({ x: 0, y: 0 });
		const b = sketch.addPoint({ x, y });
		const m = sketch.addPoint({ x: x / 2, y: y / 2 });
		sketch.addLine(a.id, b.id);
		const viewport = new Viewport();
		viewport.zoom = 2;
		viewport.pointBadgeOffsets = new Map();
		const lineBadges = new LineBadgeLayout(sketch, viewport);
		const positions: Vec2[] = [];
		const ctx = {
			sketch,
			viewport,
			lineBadges,
			renderBadge: (_id: string, pos: Vec2) => {
				positions.push(pos);
				return pos;
			},
		} as unknown as ConstraintRenderContext;
		const midpoint = new MidpointConstraint('mid', m.id, b.id, a.id);
		const onLine = new PointOnLineConstraint('on', m.id, a.id, b.id);
		midpoint.render(ctx);
		onLine.render(ctx);
		positions.push(lineBadges.place(b.id, a.id)!, lineBadges.place(a.id, b.id)!);
		const center = viewport.worldToScreen(m);
		const normal = new Vec2(-y, -x).normalize();
		assert.ok(positions[0].distanceTo(center.clone().addScaledVector(normal, 14)) < 1e-6);
		for (const [i, pos] of positions.entries()) {
			assert.ok(Math.abs(pos.clone().sub(center).dot(normal) - 14) < 1e-6);
			for (const other of positions.slice(0, i)) {
				assert.ok(Math.max(Math.abs(pos.x - other.x), Math.abs(pos.y - other.y)) >= 20);
			}
		}
		assert.equal(midpoint.distanceTo(positions[0], sketch, viewport), 0);
		assert.equal(onLine.distanceTo(positions[1], sketch, viewport), 0);
	});
}
