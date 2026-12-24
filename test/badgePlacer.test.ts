import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BADGE_SPACING, BadgePlacer } from '../src/canvas/badgePlacer';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { SymmetryConstraint, type ConstraintRenderContext } from '../src/solver/constraints';

function assertSeparate(badges: Vec2[]): void {
	for (const [i, a] of badges.entries()) {
		for (const b of badges.slice(0, i)) {
			assert.ok(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) >= BADGE_SPACING - 1e-3);
		}
	}
}

test('badges that ask for one spot are spread around it', () => {
	const placer = new BadgePlacer(new SketchDocument(), new Viewport());
	const desired = new Vec2(33.3, -7.7);
	const badges = Array.from({ length: 200 }, () => placer.place(desired));
	assert.ok(badges[0].distanceTo(desired) < 1e-9);
	assert.ok(badges.slice(0, 9).every(badge => badge.distanceTo(desired) <= BADGE_SPACING * Math.SQRT2 + 1e-6));
	assertSeparate(badges);
});

test('partly overlapping badges move apart and free ones stay', () => {
	const placer = new BadgePlacer(new SketchDocument(), new Viewport());
	const desired = [new Vec2(0, 0), new Vec2(7, 5), new Vec2(-13, 3), new Vec2(100, 100)];
	const badges = desired.map(pos => placer.place(pos));
	assertSeparate(badges);
	assert.deepEqual(badges[0], desired[0]);
	assert.deepEqual(badges[3], desired[3]);
});

test('a moved badge does not cover a sketch point', () => {
	const sketch = new SketchDocument();
	const viewport = new Viewport();
	const spot = viewport.worldToScreen(sketch.addPoint({ x: 5, y: 5 }));
	const placer = new BadgePlacer(sketch, viewport);
	const desired = spot.clone().add(new Vec2(-20, 0));
	placer.place(desired);
	for (let i = 0; i < 6; i++) {
		const pos = placer.place(desired);
		assert.ok(Math.max(Math.abs(pos.x - spot.x), Math.abs(pos.y - spot.y)) >= 13 - 1e-3);
	}
});

test('a badge moves off a sketch point but keeps the usual distance to its own point', () => {
	const sketch = new SketchDocument();
	const viewport = new Viewport();
	const spot = viewport.worldToScreen(sketch.addPoint({ x: 5, y: 5 }));
	for (const offset of [new Vec2(12, -12), new Vec2(0, 14), new Vec2(9.9, -9.9)]) {
		const desired = spot.clone().add(offset);
		assert.deepEqual(new BadgePlacer(sketch, viewport).place(desired), desired);
	}
	const moved = new BadgePlacer(sketch, viewport).place(spot.clone().add(new Vec2(3, 2)));
	assert.ok(Math.max(Math.abs(moved.x - spot.x), Math.abs(moved.y - spot.y)) >= 13 - 1e-3);
	assert.ok(moved.distanceTo(spot) < 30);
});

test('symmetry is hit at its moved badges, not at their old spots', () => {
	const sketch = new SketchDocument();
	const a = sketch.addPoint({ x: -50, y: 10 });
	const b = sketch.addPoint({ x: 50, y: 10 });
	const viewport = new Viewport();
	viewport.pointBadgeOffsets = new Map();
	const symmetry = new SymmetryConstraint('sym', a.id, b.id, 'origin', 'axis_y', 'axis_y');
	const placer = new BadgePlacer(sketch, viewport);
	const oldSpot = viewport.worldToScreen(a).add(new Vec2(12, -12));
	placer.place(oldSpot);
	const badges: Vec2[] = [];
	symmetry.render({
		sketch,
		viewport,
		renderBadge: (_id: string, pos: Vec2) => {
			badges.push(placer.place(pos));
			return badges[badges.length - 1];
		},
	} as unknown as ConstraintRenderContext);
	assert.equal(badges.length, 2);
	for (const badge of badges) assert.ok(symmetry.distanceTo(badge, sketch, viewport)! < 1e-6);
	assert.ok(symmetry.distanceTo(oldSpot, sketch, viewport)! > 10);
});
