import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findSnapTarget, applySnapConstraint } from '../src/canvas/snapping';
import { ConstraintTool } from '../src/canvas/tools/constraints/constraint';
import { SelectTool } from '../src/canvas/tools/selection/select';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { CoincidentConstraint } from '../src/solver/constraints';

function scene() {
	const sketch = new SketchDocument();
	const viewport = new Viewport();
	viewport.zoom = 3;
	const point = (x: number, y: number) => sketch.addPoint({ x, y }).id;
	const circle = (x: number, y: number, r: number) => sketch.addCircle(point(x, y), r);
	const arc = (x: number, y: number, r: number) =>
		sketch.addArc(point(x, y), point(x + r, y), point(x, y + r), r, false);
	/** Drags a point through the positions and releases it, as the canvas does. */
	const drag = (id: string, ...path: [number, number][]) => {
		const host: any = {
			sketch,
			viewport,
			isDraggingPoint: true,
			draggedPointId: id,
			dragPointStartWorld: sketch.points.get(id)!.clone(),
			preDragSnapshot: sketch.takeSnapshot(),
			hasDragged: false,
			lastMouseScreen: new Vec2(),
			render() {},
			getScreenPos: (e: Vec2) => e,
			findSnap: (screen: Vec2, excludePointId?: string) =>
				findSnapTarget(sketch, viewport, screen, {
					activeTool: 'select',
					isSnapModifierPressed: false,
					isSnappingEnabled: false,
					excludePointId,
				}),
			applySnapConstraintIfNeeded: (pointId: string, snap: any) => applySnapConstraint(sketch, pointId, snap),
		};
		let screen = new Vec2();
		for (const [x, y] of path) {
			screen = viewport.worldToScreen(new Vec2(x, y));
			host.lastMouseScreen = screen;
			SelectTool.handleDragMouseMove(host, screen as any, screen, new Vec2(x, y));
		}
		SelectTool.handleMouseUp(host, screen as any);
	};
	const types = () =>
		[...sketch.constraints.values()]
			.map(c => c.type)
			.filter(type => type !== 'arc_endpoints')
			.sort();
	return { sketch, point, circle, arc, drag, types };
}

describe('Centers of circles and arcs', () => {
	it('dragging the shared center of concentric curves adds nothing', () => {
		for (const kind of ['circle', 'arc'] as const) {
			const s = scene();
			const a = s.circle(41, 32, 20);
			const b = s[kind](41, 32, 8);
			s.sketch.addConcentricConstraint(a.id, b.id);
			for (const id of [a.centerId, b.centerId]) {
				s.drag(id, [50, 40], [63, 47]);
				assert.deepEqual(s.types(), ['concentric']);
			}
			const [p, q] = [a, b].map(c => s.sketch.points.get(c.centerId)!);
			assert.ok(p.distanceTo(q) < 1e-6);
			assert.ok(p.distanceTo(new Vec2(41, 32)) > 10);
		}
	});

	it('dragging any of three concentric circles adds nothing', () => {
		const s = scene();
		const [a, b, c] = [20, 14, 8].map(r => s.circle(41, 32, r));
		s.sketch.addConcentricConstraint(a.id, b.id);
		s.sketch.addConcentricConstraint(b.id, c.id);
		for (const { centerId } of [a, b, c]) {
			s.drag(centerId, [50, 40], [63, 47]);
			assert.deepEqual(s.types(), ['concentric', 'concentric']);
		}
	});

	it('dropping a center on another center makes the curves concentric in one undo step', () => {
		for (const kind of ['circle', 'arc'] as const) {
			const s = scene();
			const a = s.circle(41, 32, 20);
			const b = s[kind](111, 62, 8);
			const before = s.sketch.takeSnapshot();
			s.drag(b.centerId, [70, 40], [41.5, 32]);
			assert.deepEqual(s.types(), ['concentric']);
			assert.ok(s.sketch.points.get(a.centerId)!.distanceTo(s.sketch.points.get(b.centerId)!) < 1e-6);
			assert.ok(s.sketch.undo());
			assert.deepEqual(s.sketch.takeSnapshot(), before);
		}
	});

	it('a center dropped on a vertex or the origin still gets Coincident', () => {
		const s = scene();
		const a = s.circle(41, 32, 20);
		s.sketch.addLine(s.point(101, 62), s.point(151, 92));
		s.drag(a.centerId, [80, 40], [101, 62]);
		assert.deepEqual(s.types(), ['coincident']);
		const b = s.circle(-41, 32, 9);
		s.drag(b.centerId, [-20, 10], [0, 0]);
		assert.deepEqual(s.types(), ['coincident', 'coincident']);
	});

	it('the Coincident tool makes two selected centers concentric', () => {
		const s = scene();
		const [a, b] = [s.circle(41, 32, 20), s.circle(111, 62, 8)];
		s.sketch.selection.pointIds.add(a.centerId);
		s.sketch.selection.pointIds.add(b.centerId);
		const messages: string[] = [];
		ConstraintTool.applyConstraintToSelection('coincident', {
			sketch: s.sketch,
			showToast: (message: string) => messages.push(message),
		} as any);
		assert.deepEqual(s.types(), ['concentric']);
		assert.deepEqual(messages, ['Concentric constraint applied']);
	});

	it('keeps Coincident between corners of two contours that are also centers', () => {
		const s = scene();
		const [a, b] = [s.circle(41, 32, 20), s.circle(111, 62, 8)];
		s.sketch.addLine(a.centerId, s.point(41, 90));
		const line = s.sketch.addLine(b.centerId, s.point(170, 62));
		assert.equal(s.sketch.addCoincidentConstraint(a.centerId, b.centerId)?.type, 'coincident');
		s.sketch.removeEntity(line.id);
		assert.equal(s.sketch.addCoincidentConstraint(a.centerId, b.centerId)?.type, 'concentric');
		assert.deepEqual(s.types(), ['concentric']);
	});

	it('Concentric replaces Coincident from an older sketch and is added once', () => {
		const s = scene();
		const [a, b] = [s.circle(41, 32, 20), s.circle(111, 62, 8)];
		s.sketch.addConstraint(new CoincidentConstraint('old', a.centerId, b.centerId));
		const added = s.sketch.addConcentricConstraint(a.id, b.id);
		assert.ok(added);
		assert.equal(s.sketch.addConcentricConstraint(b.id, a.id), added);
		assert.deepEqual(s.types(), ['concentric']);
	});

	it('a dragged center follows the cursor instead of the center joined to it', () => {
		const join: Record<string, (s: ReturnType<typeof scene>, a: string, b: string) => unknown> = {
			concentric: (s, a, b) => s.sketch.addConcentricConstraint(a, b),
			coincident: (s, a, b) =>
				s.sketch.addConstraint(
					new CoincidentConstraint('old', s.sketch.circles.get(a)!.centerId, s.sketch.circles.get(b)!.centerId)
				),
		};
		for (const [name, add] of Object.entries(join)) {
			const s = scene();
			const [a, b] = [s.circle(41, 32, 20), s.circle(41, 32, 8)];
			add(s, a.id, b.id);
			const center = s.sketch.points.get(a.centerId)!;
			// Both steps are shorter than the snapping distance.
			s.drag(a.centerId, [42.3, 33.2]);
			assert.ok(center.distanceTo(new Vec2(42.3, 33.2)) < 1e-3, name);
			s.drag(b.centerId, [43.7, 34.4]);
			assert.ok(center.distanceTo(new Vec2(43.7, 34.4)) < 1e-3, name);
			assert.deepEqual(s.types(), [name]);
		}
	});

	it('the shared center of concentric circles attaches to other geometry', () => {
		const targets: Record<string, (s: ReturnType<typeof scene>) => unknown> = {
			point_on_line: s => s.sketch.addLine(s.point(71, 2), s.point(71, 92)),
			point_on_circle: s => s.circle(95, 59, 30),
			coincident: s => s.point(71, 41),
			concentric: s => s.circle(71, 41, 13),
		};
		for (const [type, add] of Object.entries(targets)) {
			for (const dragged of [0, 1]) {
				const s = scene();
				const circles = [s.circle(41, 32, 20), s.circle(41, 32, 8)];
				s.sketch.addConcentricConstraint(circles[0].id, circles[1].id);
				add(s);
				s.drag(circles[dragged].centerId, [55, 36], [71.4, 41]);
				assert.deepEqual(s.types(), ['concentric', type].sort());
				for (const c of circles) {
					assert.ok(s.sketch.points.get(c.centerId)!.distanceTo(new Vec2(71, 41)) < 0.5, type);
				}
			}
		}
		const s = scene();
		const circles = [s.circle(41, 32, 20), s.circle(41, 32, 8)];
		s.sketch.addConcentricConstraint(circles[0].id, circles[1].id);
		s.drag(circles[0].centerId, [50, 20], [63, 0.5]);
		assert.deepEqual(s.types(), ['concentric', 'point_on_line']);
		assert.ok(Math.abs(s.sketch.points.get(circles[1].centerId)!.y) < 1e-6);
	});

	describe('a stricter constraint on either concentric center', () => {
		type S = ReturnType<typeof scene>;
		// Each builds the weaker constraint on center a and the stricter one on center b.
		const cases: Record<string, (s: S, a: string, b: string) => [() => any, () => any]> = {
			'point on line by the end of the line': ({ sketch, point }, a, b) => {
				const end = point(71, 2);
				const line = sketch.addLine(end, point(75, 92)).id;
				return [() => sketch.addPointOnLineConstraint(a, line), () => sketch.addCoincidentConstraint(b, end)];
			},
			'point on line by midpoint': ({ sketch, point }, a, b) => {
				const line = sketch.addLine(point(71, 2), point(75, 92)).id;
				return [() => sketch.addPointOnLineConstraint(a, line), () => sketch.addMidpointConstraint(b, line)];
			},
			'point on line by collinear points': ({ sketch, point }, a, b) => {
				const [p, q] = [point(71, 2), point(75, 92)];
				const line = sketch.addLine(p, q).id;
				return [
					() => sketch.addPointOnLineConstraint(a, line),
					() => sketch.addThreePointCollinearConstraint(p, b, q),
				];
			},
			'point on axis by the origin': ({ sketch }, a, b) => [
				() => sketch.addPointOnAxisConstraint(a, 'x'),
				() => sketch.addOriginCoincidentConstraint(b),
			],
			'horizontal by coincident': ({ sketch, point }, a, b) => {
				const p = point(71, 2);
				return [() => sketch.addHorizontalConstraint(a, p), () => sketch.addCoincidentConstraint(p, b)];
			},
			'vertical by concentric': (s, a, b) => {
				const other = s.circle(71, 12, 5).centerId;
				return [() => s.sketch.addVerticalConstraint(other, a), () => s.sketch.addCoincidentConstraint(b, other)];
			},
		};
		for (const [name, build] of Object.entries(cases)) {
			for (const kind of ['circle', 'arc'] as const) {
				it(`replaces and refuses ${name} (${kind})`, () => {
					for (const swap of [false, true]) {
						const make = () => {
							const s = scene();
							const curves = [s.circle(41, 32, 20), s[kind](41, 32, 8)];
							const concentric = s.sketch.addConcentricConstraint(curves[0].id, curves[1].id)!;
							if (swap) curves.reverse();
							return { s, concentric, adds: build(s, curves[0].centerId, curves[1].centerId) };
						};
						const ids = (s: S) => [...s.sketch.constraints.values()].filter(c => c.type !== 'arc_endpoints').map(c => c.id);
						const first = make();
						assert.ok(first.adds[0]());
						const stricter = first.adds[1]();
						assert.ok(stricter);
						assert.deepEqual(ids(first.s), [first.concentric.id, stricter.id]);
						const second = make();
						const kept = second.adds[1]();
						assert.ok(kept);
						assert.equal(second.adds[0](), null);
						assert.deepEqual(ids(second.s), [second.concentric.id, kept.id]);
					}
				});
			}
		}
	});

	it('dragging the shared center along a line to its end or middle leaves one constraint', () => {
		for (const dragged of [0, 1]) {
			for (const [type, target] of [
				['coincident', [71.4, 2.3]],
				['midpoint', [71.3, 47.2]],
			] as const) {
				const s = scene();
				s.sketch.addLine(s.point(71, 2), s.point(71, 92));
				const circles = [s.circle(41, 32, 20), s.circle(41, 32, 8)];
				s.sketch.addConcentricConstraint(circles[0].id, circles[1].id);
				s.drag(circles[0].centerId, [55, 36], [71.4, 25]);
				assert.deepEqual(s.types(), ['concentric', 'point_on_line']);
				s.drag(circles[dragged].centerId, [71, 15], [...target]);
				assert.deepEqual(s.types(), ['concentric', type].sort());
			}
		}
	});
});
