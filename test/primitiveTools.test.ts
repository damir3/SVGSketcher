import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SketchDocument } from '../src/model/sketch';
import { LineTool } from '../src/canvas/tools/primitives/line';
import { CircleTool } from '../src/canvas/tools/primitives/circle';
import { RectangleTool } from '../src/canvas/tools/primitives/rectangle';
import { SlotTool } from '../src/canvas/tools/primitives/slot';
import { ArcTool } from '../src/canvas/tools/primitives/arc';
import { PolygonTool } from '../src/canvas/tools/primitives/polygon';
import { EllipseTool } from '../src/canvas/tools/primitives/ellipse';
import { SplineTool } from '../src/canvas/tools/primitives/spline';
import { CanvasInteraction } from '../src/canvas/interaction';
import { Viewport } from '../src/canvas/viewport';
import { findLineDirectionSnap } from '../src/canvas/lineDirectionSnap';
import { findLineGuides } from '../src/canvas/lineGuideSnap';
import {
	applyAutoOrientation,
	applySnapConstraint,
	computeAxisSnappedWorldPos,
	findSnapTarget,
} from '../src/canvas/snapping';
import { TrimTool } from '../src/canvas/tools/modify/trim';
import { FilletTool } from '../src/canvas/tools/modify/fillet';
import { ChamferTool } from '../src/canvas/tools/modify/chamfer';
import { sketchPrimitiveToGeoCurve } from '../src/math/intersection';
import { CircularPatternTool } from '../src/canvas/tools/modify/circularPattern';
import { MirrorTool } from '../src/canvas/tools/modify/mirror';
import { RectangularPatternTool } from '../src/canvas/tools/modify/rectangularPattern';
import {
	TangentLineCircleConstraint,
	TangentCircleCircleConstraint,
	MidpointConstraint,
	ParallelConstraint,
	PerpendicularConstraint,
	EqualLengthConstraint,
	EqualRadiusConstraint,
	RadiusConstraint,
	DistanceConstraint,
	AngleConstraint,
	CoincidentConstraint,
	PointOnLineConstraint,
	PointOnCircleConstraint,
} from '../src/solver/constraints';
import type { ToolContext, ToolMouseEvent } from '../src/canvas/tools/types';
import { Vec2 } from '../src/math/vector';
import { setAutoConstraintEnabled } from '../src/settings/preferences';

// Off by default.
setAutoConstraintEnabled('equal', true);

function createMockContext(sketch: SketchDocument): { ctx: ToolContext; isConstruction: { value: boolean } } {
	const isConstruction = { value: false };
	const ctx: ToolContext = {
		sketch,
		viewport: {
			zoom: 1,
			panX: 0,
			panY: 0,
			worldToScreen: (p: { x: number; y: number }) => new Vec2(p.x, p.y),
			screenToWorld: (p: { x: number; y: number }) => new Vec2(p.x, p.y),
		} as any,
		renderer: {
			clearPreviews: () => {},
			renderSnapIndicator: () => {},
		} as any,
		svg: {} as any,
		get isConstructionMode() {
			return isConstruction.value;
		},
		get lineType() {
			return isConstruction.value ? 'construction' : 'solid';
		},
		requestRender: () => {},
		setTool: () => {},
		setCursor: () => {},
		showToast: () => {},
		findSnap: () => null,
		applySnapConstraintIfNeeded: (pointId: string, snap: any) => {
			if (!snap || !snap.id) return;
			if (snap.type === 'point' && snap.id !== pointId) {
				if (snap.id === 'origin') {
					sketch.addOriginCoincidentConstraint(pointId);
				} else {
					sketch.addCoincidentConstraint(pointId, snap.id);
				}
			} else if (snap.type === 'line') {
				if (snap.id === 'axis_x' || snap.id === 'axis_y') {
					sketch.addPointOnAxisConstraint(pointId, snap.id === 'axis_x' ? 'x' : 'y');
				} else {
					sketch.addPointOnLineConstraint(pointId, snap.id);
				}
			} else if (snap.type === 'circle') {
				sketch.addPointOnCircleConstraint(pointId, snap.id);
			} else if (snap.type === 'ellipse') {
				sketch.addPointOnEllipseConstraint(pointId, snap.id);
			} else if (snap.type === 'spline') {
				sketch.addPointOnSplineConstraint(pointId, snap.id);
			}
		},
		findPointNear: (screen: Vec2, threshold = 16) => {
			for (const p of sketch.points.values()) {
				if (Math.hypot(screen.x - p.x, screen.y - p.y) <= threshold) {
					return p;
				}
			}
			return null;
		},
		findLineNear: () => null,
		findCircleNear: () => null,
		findArcNear: () => null,
		findEllipseNear: () => null,
		findEllipticalArcNear: () => null,
		findSplineNear: () => null,
		toGeoCurve: () => null,
		findTrimTarget: () => null,
		get isSnapModifierPressed() {
			return false;
		},
	};
	return { ctx, isConstruction };
}

function makeMouseEvent(worldX: number, worldY: number, snap: any = null): ToolMouseEvent {
	return {
		raw: { preventDefault() {} } as MouseEvent,
		screen: new Vec2(worldX, worldY),
		client: new Vec2(worldX, worldY),
		world: new Vec2(worldX, worldY),
		snap,
		effectiveWorld: snap ? snap.worldPos : new Vec2(worldX, worldY),
		effectiveScreen: snap ? snap.screenPos : new Vec2(worldX, worldY),
	};
}

describe('Line direction and length snaps', () => {
	function scene() {
		const sketch = new SketchDocument();
		const viewport = new Viewport();
		viewport.zoom = 3;
		const pt = (x: number, y: number) => sketch.addPoint({ x, y }, true);
		const a = pt(10, 10);
		const b = pt(90, 70);
		const guide = sketch.addLine(a.id, b.id, 'construction');
		const tool = new LineTool();
		const ctx: ToolContext & { isSnappingEnabled: boolean; isSnapModifierPressed: boolean } = {
			...createMockContext(sketch).ctx,
			viewport,
			isSnappingEnabled: true,
			isSnapModifierPressed: false,
			applySnapConstraintIfNeeded: (id: string, snap: ToolMouseEvent['snap']) => applySnapConstraint(sketch, id, snap),
			applyAutoOrientationConstraint: (a: string, b: string) => applyAutoOrientation(sketch, a, b),
			getAxisSnappedWorldPos: (start: Vec2, end: Vec2, snap: ToolMouseEvent['snap']) =>
				computeAxisSnappedWorldPos(start, end, snap, ctx.isSnapModifierPressed),
		};
		const event = (x: number, y: number) =>
			makeMouseEvent(
				x,
				y,
				findSnapTarget(sketch, viewport, viewport.worldToScreen({ x, y }), {
					activeTool: 'line',
					isSnappingEnabled: ctx.isSnappingEnabled,
					isSnapModifierPressed: ctx.isSnapModifierPressed,
				})
			);
		tool.activate(ctx);
		return { sketch, viewport, a, b, guide, pt, ctx, event, tool };
	}

	it('previews and commits Equal on Enter and follows the reference length after undo, redo and SVG', () => {
		const { sketch, a, b, tool, event } = scene();
		const before = sketch.takeSnapshot();
		tool.onMouseDown(event(-55, -45));
		const move = event(5.6, 35.8);
		tool.onMouseMove(move);
		assert.equal(tool.popup.getNumericValue('length'), 100);
		assert.equal(sketch.constraints.size, 0);
		tool.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
		tool.cancel();
		const line = [...sketch.lines.values()].at(-1)!;
		assert.ok(sketch.getPoint(line.p2Id)!.distanceTo(new Vec2(5, 35)) < 1e-6);
		const [equal] = sketch.constraints.values();
		assert.ok(equal instanceof EqualLengthConstraint);
		assert.equal(sketch.constraints.size, 1);
		assert.ok(sketch.undo());
		assert.deepEqual(sketch.takeSnapshot(), before);
		assert.ok(sketch.redo());
		const copy = new SketchDocument();
		assert.ok(copy.importSVG(sketch.exportSVG()).success);
		copy.getPoint(b.id)!.x += 15;
		copy.solve();
		const refLength = copy.getPoint(a.id)!.distanceTo(copy.getPoint(b.id)!);
		assert.ok(Math.abs(copy.getPoint(line.p1Id)!.distanceTo(copy.getPoint(line.p2Id)!) - refLength) < 1e-5);
	});

	for (const [kind, x, y] of [
		['parallel', 20.5, 50.1],
		['perpendicular', -120.5, 70.1],
		['horizontal', 40.5, -9.9],
	] as const) {
		it(`combines Equal with ${kind} without changing the previewed direction`, () => {
			const { sketch, tool, event } = scene();
			tool.onMouseDown(event(-60, -10));
			tool.onMouseDown(event(x, y));
			tool.cancel();
			const line = [...sketch.lines.values()].at(-1)!;
			assert.deepEqual([...sketch.constraints.values()].map(c => c.type).sort(), ['equal_length', kind].sort());
			assert.ok(Math.abs(sketch.getPoint(line.p1Id)!.distanceTo(sketch.getPoint(line.p2Id)!) - 100) < 1e-6);
		});
	}

	for (const first of [true, false]) {
		it(`snaps the ${first ? 'start' : 'end'} onto the extension and keeps the source segment intact`, () => {
			const { sketch, tool, event, a, b, guide } = scene();
			const hit = first ? event(-30.6, -19.2) : event(109.4, 85.8);
			const free = event(20, 65);
			tool.onMouseDown(first ? hit : free);
			tool.onMouseMove(first ? free : hit);
			tool.onMouseDown(first ? free : hit);
			tool.cancel();
			assert.equal(sketch.lines.size, 2);
			assert.deepEqual([guide.p1Id, guide.p2Id], [a.id, b.id]);
			const line = [...sketch.lines.values()].at(-1)!;
			const id = first ? line.p1Id : line.p2Id;
			const c = [...sketch.constraints.values()].find(c => c instanceof PointOnLineConstraint)!;
			assert.equal(c.pointId, id);
			assert.deepEqual([c.lineP1Id, c.lineP2Id], [a.id, b.id]);
			const expected = first ? new Vec2(-30, -20) : new Vec2(110, 85);
			assert.ok(sketch.getPoint(id)!.distanceTo(expected) < 1e-6);
			assert.ok(sketch.undo());
			assert.equal(sketch.lines.size, 1);
			assert.ok(sketch.redo());
			const copy = new SketchDocument();
			assert.ok(copy.importSVG(sketch.exportSVG()).success);
			const origin = copy.getPoint(a.id)!;
			const end = copy.getPoint(b.id)!;
			end.y -= 12;
			copy.solve();
			const dir = end.clone().sub(origin).normalize();
			assert.ok(Math.abs(copy.getPoint(id)!.clone().sub(origin).cross(dir)) < 1e-5);
		});
	}

	it('cancels the provisional extension point and its constraint together', () => {
		const { sketch, tool, event } = scene();
		const before = sketch.takeSnapshot();
		tool.onMouseDown(event(109.4, 85.8));
		assert.ok([...sketch.constraints.values()].some(c => c instanceof PointOnLineConstraint));
		tool.cancel();
		assert.deepEqual(sketch.takeSnapshot(), before);
	});

	it('drops a perpendicular onto an extension without lengthening the guide', () => {
		const { sketch, tool, event } = scene();
		tool.onMouseDown(event(-60, 20));
		tool.onMouseDown(event(-29.7, -19.9));
		const line = [...sketch.lines.values()].at(-1)!;
		assert.ok(sketch.getPoint(line.p2Id)!.distanceTo(new Vec2(-30, -20)) < 1e-6);
		assert.deepEqual([...sketch.constraints.values()].map(c => c.type).sort(), ['perpendicular', 'point_on_line']);
	});

	it('matches the guide length when continuing from its endpoint along the extension', () => {
		const { sketch, tool, event, a } = scene();
		tool.onMouseDown(event(a.x, a.y));
		const move = event(-70.5, -50.2);
		tool.onMouseMove(move);
		assert.equal(tool.popup.getNumericValue('length'), 100);
		tool.onMouseDown(move);
		const line = [...sketch.lines.values()].at(-1)!;
		assert.equal(line.p1Id, a.id);
		assert.ok(sketch.getPoint(line.p2Id)!.distanceTo(new Vec2(-70, -50)) < 1e-6);
		assert.deepEqual([...sketch.constraints.values()].map(c => c.type).sort(), ['equal_length', 'point_on_line']);
	});

	it('renders a dashed extension before the first click and separates Equal from the direction marker', () => {
		const { sketch, viewport, tool, event } = scene();
		const preview = (e: ToolMouseEvent) => {
			const elements: Array<{ tag: string; attrs: Record<string, string> }> = [];
			const previous = globalThis.document;
			try {
				globalThis.document = {
					createElementNS(_ns: string, tag: string) {
						const attrs: Record<string, string> = {};
						elements.push({ tag, attrs });
						return {
							style: {},
							setAttribute(key: string, value: string) {
								attrs[key] = value;
							},
						};
					},
				} as unknown as Document;
				tool.renderPreview({
					sketch,
					viewport,
					snap: e.snap,
					cursorWorld: e.world,
					cursorScreen: e.screen,
					isConstruction: false,
					targetGroup: { appendChild() {} } as unknown as SVGGElement,
				});
			} finally {
				globalThis.document = previous;
			}
			return elements;
		};
		const guide = preview(event(109.4, 85.8));
		const dash = guide.find(el => el.attrs['stroke-dasharray'])!;
		assert.equal(dash.tag, 'line');
		assert.deepEqual([dash.attrs.x1, dash.attrs.y1, dash.attrs.x2, dash.attrs.y2], ['670', '90', '730', '45']);
		tool.onMouseDown(event(-60, -10));
		const markers = preview(event(20.5, 50.1));
		assert.ok(!markers.some(el => el.tag === 'text'));
		const locations = new Set(markers.filter(el => el.tag === 'path').map(el => el.attrs.transform));
		assert.equal(locations.size, 2);
		tool.cancel();
	});

	it('keeps vertices ahead of an extension and Equal', () => {
		const { sketch, pt, tool, event } = scene();
		const vertex = pt(110, 85);
		tool.onMouseDown(event(50, 5));
		tool.onMouseDown(event(109.4, 85.8));
		tool.cancel();
		assert.equal([...sketch.lines.values()].at(-1)?.p2Id, vertex.id);
		assert.equal(sketch.constraints.size, 0);
	});

	it('keeps typed dimensions ahead of inferred lengths and extension points', () => {
		const { sketch, tool, event } = scene();
		tool.onMouseDown(event(50, 5));
		tool.popup.setValue('length', '95 + 4');
		tool.popup.setLocked('length', true, true);
		tool.onMouseDown(event(109.4, 85.8));
		tool.cancel();
		const line = [...sketch.lines.values()].at(-1)!;
		assert.equal(sketch.getDistanceConstraint(line.p1Id, line.p2Id)?.expression, '95 + 4');
		assert.equal(sketch.constraints.size, 1);
	});

	it('allows Equal along a locked angle', () => {
		const { sketch, tool, event } = scene();
		tool.onMouseDown(event(-55, -45));
		tool.popup.setValue('angle', 45);
		tool.popup.setLocked('angle', true, true);
		tool.onMouseDown(event(5.6, 35.8));
		tool.cancel();
		const line = [...sketch.lines.values()].at(-1)!;
		const expected = sketch
			.getPoint(line.p1Id)!
			.clone()
			.add(Vec2.fromPolar(100, Math.PI / 4));
		assert.ok(sketch.getPoint(line.p2Id)!.distanceTo(expected) < 1e-6);
		assert.deepEqual([...sketch.constraints.values()].map(c => c.type).sort(), ['angle', 'equal_length']);
	});

	it('matches the full midpoint line length to a guide', () => {
		const { sketch, tool } = scene();
		tool.setMode('midpoint');
		tool.onMouseDown(makeMouseEvent(-55, -45));
		tool.onMouseMove(makeMouseEvent(-24.7, -4.6));
		assert.equal(tool.popup.getNumericValue('length'), 100);
		tool.onMouseDown(makeMouseEvent(-24.7, -4.6));
		assert.deepEqual([...sketch.constraints.values()].map(c => c.type).sort(), ['equal_length', 'midpoint']);
	});

	it('Cmd/Ctrl bypasses an extension at either end, the snapping toggle does not', () => {
		for (const modifier of [false, true]) {
			const { sketch, tool, ctx, event } = scene();
			ctx.isSnappingEnabled = modifier;
			ctx.isSnapModifierPressed = modifier;
			tool.onMouseDown(event(109.4, 85.8));
			tool.onMouseDown(event(50, 5));
			tool.cancel();
			const line = [...sketch.lines.values()].at(-1)!;
			const moved = sketch.getPoint(line.p1Id)!.distanceTo(new Vec2(109.4, 85.8));
			assert.equal(moved < 1e-6, modifier);
			assert.equal([...sketch.constraints.values()].some(c => c.type === 'point_on_line'), !modifier);
			if (modifier) assert.equal(sketch.constraints.size, 0);
		}
	});

	it('uses screen-space tolerances and ignores invisible lines, spline handles and degenerate lines', () => {
		const { sketch, viewport, guide, pt } = scene();
		const find = (x: number, y: number) => findLineGuides(sketch, viewport, new Vec2(x, y), new Vec2(-55, -45));
		assert.equal(find(5.6, 35.8).equal?.lineId, guide.id);
		assert.equal(find(109.4, 85.8).extension?.id, guide.id);
		assert.equal(find(50, 40).extension, undefined);
		assert.equal(find(92, 71.5).extension, undefined);
		viewport.zoom = 6;
		assert.equal(find(5.6, 35.8).equal, undefined);
		assert.equal(find(109.4, 85.8).extension, undefined);
		viewport.zoom = 3;
		viewport.pan(2000, 0);
		sketch.addLine(pt(-690, 10).id, pt(-590, 10).id, 'spline_handle');
		sketch.addLine(pt(-680, 0).id, pt(-680, 0).id);
		assert.equal(find(5.6, 35.8).equal, undefined);
		assert.equal(find(109.4, 85.8).extension, undefined);
	});

	for (const kind of ['parallel', 'perpendicular'] as const) {
		it(`keeps a ${kind} segment associated through rotation, undo and redo`, () => {
			const { sketch, a, b, tool, event } = scene();
			const start = new Vec2(5, 55);
			const parallel = kind === 'parallel';
			const end = parallel ? new Vec2(45, 85) : new Vec2(-25, 95);
			const before = sketch.takeSnapshot();
			tool.onMouseDown(event(start.x, start.y));
			const move = event(end.x + 0.4, end.y);
			tool.onMouseMove(move);
			assert.equal(tool.popup.getNumericValue('angle'), parallel ? 36.9 : 126.9);
			tool.onMouseDown(move);
			tool.cancel();
			const line = [...sketch.lines.values()].at(-1)!;
			const p = sketch.points.get(line.p1Id)!;
			const q = sketch.points.get(line.p2Id)!;
			const [constraint] = sketch.constraints.values();
			assert.equal(sketch.constraints.size, 1);
			assert.ok(constraint instanceof (parallel ? ParallelConstraint : PerpendicularConstraint));
			assert.ok(q.distanceTo(end) < 0.5);
			assert.ok(sketch.undo());
			assert.deepEqual(sketch.takeSnapshot(), before);
			assert.ok(sketch.redo());
			const referenceEnd = sketch.points.get(b.id)!;
			referenceEnd.x -= 15;
			sketch.solve();
			const ref = referenceEnd.clone().sub(sketch.points.get(a.id)!);
			const result = sketch.points.get(q.id)!.clone().sub(sketch.points.get(p.id)!);
			assert.ok(result.length() > 1);
			assert.ok(Math.abs(parallel ? ref.cross(result) : ref.dot(result)) < 1e-4);
		});
	}

	it('drops a perpendicular onto the actual segment and ends the chain', () => {
		const { sketch, tool, event } = scene();
		tool.onMouseDown(makeMouseEvent(6, 57));
		const move = event(30.3, 25.2);
		assert.equal(move.snap?.type, 'line');
		tool.onMouseDown(move);
		assert.equal(tool.popup.isOpen(), false);
		const line = [...sketch.lines.values()].at(-1)!;
		assert.ok(sketch.points.get(line.p2Id)!.distanceTo({ x: 30, y: 25 }) < 1e-6);
		assert.deepEqual([...sketch.constraints.values()].map(c => c.type).sort(), ['perpendicular', 'point_on_line']);
	});

	it('keeps an explicit length in the reverse direction on Enter', () => {
		const { sketch, tool } = scene();
		tool.onMouseDown(makeMouseEvent(20, 70));
		tool.onMouseMove(makeMouseEvent(-20.2, 40));
		tool.popup.setValue('length', '10 + 15');
		tool.popup.setLocked('length', true, true);
		tool.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
		const line = [...sketch.lines.values()].at(-1)!;
		assert.ok(sketch.points.get(line.p2Id)!.distanceTo({ x: 0, y: 55 }) < 1e-6);
		assert.equal(sketch.getDistanceConstraint(line.p1Id, line.p2Id)?.expression, '10 + 15');
		assert.ok([...sketch.constraints.values()].some(c => c instanceof ParallelConstraint));
	});

	it('gives a locked angle precedence over a nearby parallel', () => {
		const { sketch, tool } = scene();
		tool.onMouseDown(makeMouseEvent(10, 60));
		tool.popup.setValue('angle', 37);
		tool.popup.setLocked('angle', true, true);
		tool.onMouseDown(makeMouseEvent(50, 90));
		assert.equal(sketch.constraints.size, 1);
		assert.ok([...sketch.constraints.values()][0] instanceof AngleConstraint);
	});

	it('keeps existing vertices and smart features ahead of direction snaps', () => {
		const { sketch, pt, event, tool } = scene();
		const p = pt(45, 85.5);
		tool.onMouseDown(makeMouseEvent(5, 55));
		tool.onMouseDown(event(45, 85));
		assert.equal([...sketch.lines.values()].at(-1)?.p2Id, p.id);
		assert.equal(sketch.constraints.size, 0);
		tool.cancel();
		tool.onMouseDown(makeMouseEvent(26, 72));
		tool.onMouseDown(event(50, 40));
		assert.deepEqual(
			[...sketch.constraints.values()].map(c => c.type),
			['midpoint']
		);
	});

	it('keeps one axis constraint when a horizontal guide also matches', () => {
		for (const axis of ['horizontal', 'vertical']) {
			const { sketch, pt, tool } = scene();
			sketch.addLine(pt(5, 80).id, pt(80, 80).id);
			tool.onMouseDown(makeMouseEvent(5, 55));
			tool.onMouseDown(axis === 'horizontal' ? makeMouseEvent(45, 55.2) : makeMouseEvent(5.2, 15));
			assert.deepEqual([...sketch.constraints.values()].map(c => c.type), [axis]);
		}
	});

	it('adds no horizontal or vertical constraint when the ends are already held in line', () => {
		for (const mode of ['two_point', 'midpoint'] as const) {
			for (const [x, y] of [
				[1, 0],
				[0, 1],
			]) {
				for (const from of [0, 30]) {
					const { sketch, tool, event } = scene();
					tool.setMode(mode);
					tool.onMouseDown(event(from * x, from * y));
					tool.onMouseDown(event(80 * x, 80 * y));
					assert.deepEqual(
						[...sketch.constraints.values()].map(c => c.type),
						[
							from ? 'point_on_line' : 'coincident',
							'point_on_line',
							...(mode === 'midpoint' ? ['midpoint'] : []),
						]
					);
					const line = [...sketch.lines.values()].at(-1)!;
					const [a, b] = [line.p1Id, line.p2Id].map(id => sketch.points.get(id)!);
					sketch.dragPoint(b.id, b.x + 5, b.y + 7);
					assert.ok(Math.abs((x ? a.y : a.x) - (x ? b.y : b.x)) < 1e-4);
				}
			}
		}

		const { sketch, tool, event, pt } = scene();
		const guide = sketch.addLine(pt(110, 20).id, sketch.addPoint({ x: 190, y: 20 }).id);
		sketch.addHorizontalConstraint(guide.p1Id, guide.p2Id);
		tool.onMouseDown(event(126, 20));
		tool.onMouseDown(event(158, 20));
		assert.deepEqual(
			[...sketch.constraints.values()].map(c => c.type),
			['horizontal', 'point_on_line', 'point_on_line']
		);
	});

	it('keeps horizontal when the ends lie on a line that is only drawn horizontally', () => {
		const { sketch, tool, event } = scene();
		sketch.addLine(sketch.addPoint({ x: 110, y: 20 }).id, sketch.addPoint({ x: 190, y: 20 }).id);
		tool.onMouseDown(event(126, 20));
		tool.onMouseDown(event(158, 20));
		assert.deepEqual(
			[...sketch.constraints.values()].map(c => c.type),
			['point_on_line', 'point_on_line', 'horizontal']
		);
	});

	it('drops the inferred Equal once a rectangle drawn line by line is closed', () => {
		const { sketch, tool, event } = scene();
		const corners = [
			[130, 30],
			[190, 30],
			[190, 55],
			[130, 55],
		];
		for (const [x, y] of corners) tool.onMouseDown(event(x, y));
		assert.equal([...sketch.constraints.values()].filter(c => c instanceof EqualLengthConstraint).length, 1);
		tool.onMouseDown(event(130, 30));
		assert.deepEqual(
			[...sketch.constraints.values()].map(c => c.type),
			['horizontal', 'vertical', 'horizontal', 'vertical']
		);
		sketch.undo();
		assert.equal([...sketch.constraints.values()].filter(c => c instanceof EqualLengthConstraint).length, 1);
	});

	it('does not pull either endpoint into axis alignment when snapping to a vertex', () => {
		const { sketch, tool, event } = scene();
		const point = sketch.addPoint({ x: 45, y: 55.2 });
		tool.onMouseDown(makeMouseEvent(5, 55));
		tool.onMouseDown(event(45, 55));
		const line = [...sketch.lines.values()].at(-1)!;
		assert.equal(line.p2Id, point.id);
		assert.equal(sketch.points.get(line.p1Id)!.y, 55);
		assert.equal(sketch.points.get(line.p2Id)!.y, 55.2);
		assert.equal(sketch.constraints.size, 0);
	});

	it('suppresses inference while the modifier is held, but not when snapping is off', () => {
		for (const modifier of [true, false]) {
			const { sketch, tool, ctx, event } = scene();
			tool.onMouseDown(makeMouseEvent(5, 55));
			ctx.isSnapModifierPressed = modifier;
			ctx.isSnappingEnabled = modifier;
			tool.onMouseDown(event(45.4, 85));
			assert.deepEqual(
				[...sketch.constraints.values()].map(c => c.type),
				modifier ? [] : ['parallel']
			);
		}
	});

	it('resolves ties by proximity, ignores offscreen lines and bounds angular and pixel errors', () => {
		const { sketch, viewport, guide, pt } = scene();
		const start = new Vec2(5, 55);
		const find = (x: number, y: number) => findLineDirectionSnap(sketch, viewport, start, new Vec2(x, y), null);
		assert.equal(find(45, 85)?.lineId, guide.id);
		sketch.addLine(pt(200, 200).id, pt(160, 170).id);
		const closer = sketch.addLine(pt(10, 50).id, pt(50, 80).id);
		assert.equal(find(45, 85)?.lineId, closer.id);
		assert.equal(find(45, 87), null);
		assert.equal(find(7, 56.5), null);
		assert.equal(find(405, 360), null);
		viewport.pan(1000, 0);
		assert.equal(find(45, 85), null);
	});
});

describe('Corner modification shortcuts', () => {
	it('applies the previous chamfer when the next corner is clicked and refreshes the shared line', () => {
		const sketch = new SketchDocument();
		const left = sketch.addPoint(new Vec2(0, 0));
		const right = sketch.addPoint(new Vec2(100, 0));
		const shared = sketch.addLine(left.id, right.id);
		sketch.addLine(left.id, sketch.addPoint(new Vec2(0, 100)).id);
		sketch.addLine(right.id, sketch.addPoint(new Vec2(100, 100)).id);
		const { ctx } = createMockContext(sketch);
		const tool = new ChamferTool();
		tool.activate(ctx);
		tool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(sketch.lines.size, 3);
		tool.onMouseDown(makeMouseEvent(100, 0));
		assert.equal(sketch.lines.size, 4);
		assert.equal(tool.candidate?.vertexPointId, right.id);
		assert.equal(tool.candidate?.line1.otherPointId, shared.p1Id);
		assert.equal(tool.candidate?.len1, 90);
	});

	for (const reversed of [false, true])
		it(`commits Point-94 and Point-98 fillets together, reversed=${reversed}`, () => {
			const sketch = new SketchDocument();
			sketch.restoreSnapshot(
				JSON.parse(readFileSync(new URL('./fixtures/point94-fillet.json', import.meta.url), 'utf8'))
			);
			sketch.clearHistory();
			const { ctx } = createMockContext(sketch);
			ctx.toGeoCurve = (type, id) => sketchPrimitiveToGeoCurve(sketch, type, id);
			const ids = reversed ? ['Point-98', 'Point-94'] : ['Point-94', 'Point-98'];
			ctx.findPointNear = screen =>
				ids.map(id => sketch.points.get(id)!).find(p => p.distanceTo(screen) < 1e-6) ?? null;
			const tool = new FilletTool();
			tool.activate(ctx);
			for (const id of ids) {
				const p = sketch.points.get(id)!;
				tool.onMouseDown(makeMouseEvent(p.x, p.y));
			}
			assert.equal(tool.pendingFillets.length, 2);
			const previews = tool.pendingFillets.map(f => f.result!);
			assert.ok(previews.every(Boolean));
			tool.onKeyDown({ key: 'Enter', preventDefault() {} } as KeyboardEvent);
			assert.equal(tool.pendingFillets.length, 0);
			assert.equal(sketch.arcs.size, 4);
			assert.equal(sketch.splines.size, 1);
			const spline = [...sketch.splines.values()][0];
			assert.ok(!spline.pointIds.includes('Point-94') && !spline.pointIds.includes('Point-98'));
			for (const id of [spline.pointIds[0], spline.pointIds.at(-1)!]) {
				assert.ok(
					[...sketch.arcs.values()].some(a => a.startPointId === id || a.endPointId === id),
					'both spline ends connect to a fillet'
				);
			}
			assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
			assert.equal(sketch.undo(), true);
			assert.equal(sketch.arcs.size, 2);
			assert.deepEqual(sketch.splines.get('Spline-1')!.pointIds, ['Point-94', 'Point-99', 'Point-98']);
			assert.equal(sketch.canUndo(), false);
			assert.equal(sketch.redo(), true);
			assert.equal(sketch.arcs.size, 4);
		});

	it('moves the fillet handle with the cursor along a line corner bisector', () => {
		const sketch = new SketchDocument();
		const corner = sketch.addPoint(new Vec2(0, 0));
		sketch.addLine(corner.id, sketch.addPoint(new Vec2(100, 0)).id);
		sketch.addLine(corner.id, sketch.addPoint(new Vec2(0, 100)).id);
		const { ctx } = createMockContext(sketch);
		ctx.toGeoCurve = (type, id) => sketchPrimitiveToGeoCurve(sketch, type, id);
		const tool = new FilletTool();
		tool.activate(ctx);
		tool.onMouseDown(makeMouseEvent(0, 0));

		const fillet = tool.pendingFillets[0];
		const start = fillet.result;
		assert.ok(start);
		ctx.renderer.filletGizmoHandle = {
			screenX: start.midArc.x,
			screenY: start.midArc.y,
			worldMidArc: start.midArc,
			worldBisectorDir: start.bisectorDir,
			radius: start.radius,
		};
		const grab = makeMouseEvent(start.midArc.x, start.midArc.y);
		grab.raw.preventDefault = () => {};
		grab.raw.stopPropagation = () => {};
		tool.onMouseDown(grab);

		const target = new Vec2(start.midArc.x + 3.25, start.midArc.y + 3.25);
		tool.onMouseMove(makeMouseEvent(target.x, target.y));
		assert.ok(fillet.result);
		assert.ok(Math.hypot(fillet.result.midArc.x - target.x, fillet.result.midArc.y - target.y) < 1e-6);
	});

	for (const [Tool, code] of [
		[FilletTool, 'Enter'],
		[ChamferTool, 'NumpadEnter'],
	] as const) {
		it(`applies ${Tool.name} with ${code} outside the popup`, () => {
			const sketch = new SketchDocument();
			const corner = sketch.addPoint(new Vec2(0, 0));
			sketch.addLine(corner.id, sketch.addPoint(new Vec2(100, 0)).id);
			sketch.addLine(corner.id, sketch.addPoint(new Vec2(0, 100)).id);
			const { ctx } = createMockContext(sketch);
			const toolChanges: string[] = [];
			ctx.setTool = next => {
				toolChanges.push(next);
			};
			ctx.toGeoCurve = (type, id) => sketchPrimitiveToGeoCurve(sketch, type, id);
			const tool = new Tool();
			tool.activate(ctx);
			tool.onMouseDown(makeMouseEvent(0, 0));

			const interaction: CanvasInteraction = Object.assign(Object.create(CanvasInteraction.prototype), {
				activeTool: tool.id,
				activeToolInstance: tool,
				sketch,
			});
			let prevented = false;
			interaction.handleKeyDown({
				key: 'Enter',
				code,
				preventDefault: () => {
					prevented = true;
				},
			} as KeyboardEvent);

			assert.ok(prevented);
			assert.deepEqual(toolChanges, ['select']);
			assert.equal(sketch.arcs.size, tool.id === 'fillet' ? 1 : 0);
			assert.equal(sketch.lines.size, tool.id === 'chamfer' ? 3 : 2);

			interaction.setTool = next => {
				tool.deactivate();
				interaction.activeTool = next;
			};
			assert.ok(interaction.undoSketch());
			assert.equal(interaction.activeTool, 'select');
			assert.equal(sketch.arcs.size, 0);
			assert.equal(sketch.lines.size, 2);
		});
	}
});

describe('Primitive Tools Creation', () => {
	it('LineTool creates lines and does not throw stack overflow on isConstructionMode', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const lineTool = new LineTool();
		lineTool.activate(ctx);

		// First click - start point
		lineTool.onMouseDown(makeMouseEvent(10, 20));
		assert.equal(sketch.points.size, 1);
		assert.equal(sketch.lines.size, 0);
		assert.equal(lineTool.popup.isOpen(), true);
		assert.equal(lineTool.popup.getNumericValue('length'), 0);

		// Move mouse
		lineTool.onMouseMove(makeMouseEvent(100, 20));
		assert.equal(lineTool.popup.getNumericValue('length'), 90);
		assert.equal(lineTool.popup.getNumericValue('angle'), 0);

		// Second click - end point & line
		lineTool.onMouseDown(makeMouseEvent(100, 20));
		assert.equal(sketch.lines.size, 1);
		assert.equal(sketch.points.size, 2);
		assert.equal(lineTool.popup.getNumericValue('length'), 0);
	});

	it('LineTool switches modes cleanly and draws a single symmetric segment from an existing point', () => {
		const sketch = new SketchDocument();
		const center = sketch.addPoint(new Vec2(10, 20));
		const tool = new LineTool();
		tool.activate(createMockContext(sketch).ctx);
		assert.equal(tool.mode, 'two_point');
		tool.onMouseDown(makeMouseEvent(50, 60));
		tool.setMode('midpoint');
		assert.equal(sketch.points.size, 1);
		assert.equal(tool.popup.isOpen(), false);

		tool.onMouseDown(makeMouseEvent(10, 20, { type: 'point', id: center.id, worldPos: center, screenPos: center }));
		tool.onMouseMove(makeMouseEvent(13, 24));
		assert.equal(tool.popup.getNumericValue('length'), 10);
		tool.onMouseDown(makeMouseEvent(13, 24));
		const [line] = sketch.lines.values();
		assert.equal(sketch.points.size, 3);
		assert.ok(sketch.getPoint(line.p1Id)!.distanceTo(new Vec2(7, 16)) < 1e-6);
		assert.ok(sketch.getPoint(line.p2Id)!.distanceTo(new Vec2(13, 24)) < 1e-6);
		assert.ok([...sketch.constraints.values()].some(c => c instanceof MidpointConstraint));
		assert.equal(tool.popup.isOpen(), false);
		assert.equal(sketch.undo(), true);
		assert.equal(sketch.points.size, 1);
		assert.equal(sketch.lines.size, 0);
	});

	it('deletes a midpoint line and its unused center in one undo step', () => {
		for (const method of ['selection', 'withConstraint', 'line', 'endpoint']) {
			const sketch = new SketchDocument();
			const tool = new LineTool('midpoint');
			tool.activate(createMockContext(sketch).ctx);
			tool.onMouseDown(makeMouseEvent(10, 20));
			tool.onMouseDown(makeMouseEvent(13, 24));
			const [line] = sketch.lines.values();
			if (method === 'selection' || method === 'withConstraint') {
				sketch.selectEntity(line.id, 'line');
				if (method === 'withConstraint') {
					const mid = [...sketch.constraints.values()].find(c => c instanceof MidpointConstraint)!;
					sketch.selectEntity(mid.id, 'constraint', true);
				}
				sketch.deleteSelected();
			} else {
				sketch.removeEntity(method === 'line' ? line.id : line.p1Id);
			}
			assert.equal(sketch.lines.size, 0);
			assert.equal(sketch.points.size, 0);
			assert.equal(sketch.constraints.size, 0);
			assert.ok(sketch.undo());
			assert.equal(sketch.lines.size, 1);
			assert.equal(sketch.points.size, 3);
			assert.ok([...sketch.constraints.values()].some(c => c instanceof MidpointConstraint));
			assert.ok(sketch.redo());
			assert.equal(sketch.points.size, 0);
		}
	});

	it('keeps a shared midpoint when either of two lines is deleted', () => {
		for (const removeFirst of [true, false]) {
			const sketch = new SketchDocument();
			const tool = new LineTool('midpoint');
			tool.activate(createMockContext(sketch).ctx);
			tool.onMouseDown(makeMouseEvent(10, 20));
			tool.onMouseDown(makeMouseEvent(13, 24));
			const [line] = sketch.lines.values();
			const mid = [...sketch.constraints.values()].find(c => c instanceof MidpointConstraint)!;
			const branch = sketch.addLine(mid.midId, sketch.addPoint(new Vec2(30, 30)).id);
			sketch.selectEntity(removeFirst ? line.id : branch.id, 'line');
			sketch.deleteSelected();
			assert.ok(sketch.points.has(mid.midId));
			assert.equal(sketch.constraints.has(mid.id), !removeFirst);
			assert.equal(sketch.lines.size, 1);
		}
	});

	it('LineTool applies typed length and angle to the full midpoint line', () => {
		const sketch = new SketchDocument();
		const tool = new LineTool('midpoint');
		tool.activate(createMockContext(sketch).ctx);
		tool.onMouseDown(makeMouseEvent(10, 20));
		tool.popup.setValue('length', '60 / 2');
		tool.popup.setLocked('length', true, true);
		tool.popup.setValue('angle', '-90');
		tool.popup.setLocked('angle', true, true);
		tool.popup.onKeyDown?.({ key: 'Enter', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);

		const [line] = sketch.lines.values();
		assert.ok(sketch.getPoint(line.p1Id)!.distanceTo(new Vec2(10, 35)) < 1e-6);
		assert.ok(sketch.getPoint(line.p2Id)!.distanceTo(new Vec2(10, 5)) < 1e-6);
		assert.equal(sketch.getDistanceConstraint(line.p1Id, line.p2Id)?.expression, '60 / 2');
	});

	it('LineTool continues through axes and standalone points and stops at attached geometry', () => {
		const sketch = new SketchDocument();
		const first = sketch.addPoint(new Vec2(-30, -30));
		const second = sketch.addPoint(new Vec2(-30, 30));
		const existingLine = sketch.addLine(first.id, second.id);
		const standalone = sketch.addPoint(new Vec2(-10, 25));
		const attached = sketch.addPoint(new Vec2(-30, -10));
		sketch.addPointOnLineConstraint(attached.id, existingLine.id);
		const { ctx } = createMockContext(sketch);
		const tool = new LineTool();
		tool.activate(ctx);

		tool.onMouseDown(makeMouseEvent(10, 15));
		for (const [id, x, y] of [
			['axis_x', 20, 0],
			['axis_y', 0, 20],
		] as const) {
			const pos = new Vec2(x, y);
			tool.onMouseDown(makeMouseEvent(x, y, { type: 'line', id, worldPos: pos, screenPos: pos }));
			assert.equal(tool.popup.isOpen(), true);
			assert.ok([...sketch.constraints.values()].some(c => c instanceof PointOnLineConstraint && c.lineP2Id === id));
		}

		const clickPoint = (point: typeof first) => {
			tool.onMouseDown(
				makeMouseEvent(point.x, point.y, {
					type: 'point',
					id: point.id,
					worldPos: point,
					screenPos: point,
				})
			);
		};
		clickPoint(standalone);
		assert.equal([...sketch.lines.values()].at(-1)?.p2Id, standalone.id);
		assert.equal(tool.popup.isOpen(), true);

		const lineHit = new Vec2(-30, 10);
		tool.onMouseDown(
			makeMouseEvent(lineHit.x, lineHit.y, {
				type: 'line',
				id: existingLine.id,
				worldPos: lineHit,
				screenPos: lineHit,
			})
		);
		assert.equal(sketch.lines.size, 5);
		assert.equal([...sketch.lines.values()].at(-1)?.p1Id, standalone.id);
		assert.equal(tool.popup.isOpen(), false);

		for (const point of [first, attached]) {
			tool.onMouseDown(makeMouseEvent(-50, -20));
			clickPoint(point);
			assert.equal([...sketch.lines.values()].at(-1)?.p2Id, point.id);
			assert.equal(tool.popup.isOpen(), false);
		}
	});

	it('LineTool creates a centerline with the selected auxiliary line type', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const tool = new LineTool();
		tool.activate({ ...ctx, isConstructionMode: true, lineType: 'centerline' });
		tool.onMouseDown(makeMouseEvent(10, 20));
		tool.onMouseDown(makeMouseEvent(100, 20));

		const [line] = sketch.lines.values();
		assert.equal(line?.lineType, 'centerline');
		assert.equal(line?.isSplineHandle, false);
	});

	it('line type follows matching selections and falls back to the drawing mode', () => {
		const sketch = new SketchDocument();
		const a = sketch.addPoint(new Vec2(0, 0));
		const b = sketch.addPoint(new Vec2(40, 0));
		const c = sketch.addPoint(new Vec2(40, 40));
		const hidden = sketch.addLine(a.id, b.id, 'hidden');
		const circle = sketch.addCircle(c.id, 15, 'hidden');
		const solid = sketch.addLine(b.id, c.id);
		const interaction: CanvasInteraction = Object.assign(Object.create(CanvasInteraction.prototype), {
			sketch,
			render() {},
		});
		let shown: { type: string; active: boolean } | undefined;
		interaction.onConstructionChange = (active, type) => {
			shown = { type, active };
		};
		sketch.onChange(() => interaction.updateConstructionState());
		interaction.setConstructionLineType('centerline');
		assert.deepEqual(shown, { type: 'centerline', active: true });

		sketch.selectEntity(hidden.id, 'line');
		assert.deepEqual(shown, { type: 'hidden', active: true });
		interaction.toggleConstructionMode();
		assert.deepEqual(shown, { type: 'hidden', active: false });
		assert.equal(sketch.lines.get(hidden.id)?.lineType, 'solid');
		interaction.toggleConstructionMode();
		assert.deepEqual(shown, { type: 'hidden', active: true });
		assert.equal(sketch.lines.get(hidden.id)?.lineType, 'hidden');
		sketch.selectEntity(circle.id, 'circle', true);
		assert.deepEqual(shown, { type: 'hidden', active: true });
		sketch.selectEntity(solid.id, 'line', true);
		assert.deepEqual(shown, { type: 'centerline', active: true });

		interaction.setConstructionLineType('phantom');
		assert.deepEqual(shown, { type: 'phantom', active: true });
		sketch.clearSelection();
		assert.deepEqual(shown, { type: 'centerline', active: true });

		sketch.selectEntity(hidden.id, 'line');
		interaction.toggleConstructionMode();
		assert.deepEqual(shown, { type: 'phantom', active: false });
		sketch.clearSelection();
		sketch.selectEntity(hidden.id, 'line');
		assert.deepEqual(shown, { type: 'centerline', active: false });
		sketch.clearSelection();
		assert.deepEqual(shown, { type: 'centerline', active: true });
		interaction.toggleConstructionMode();
		assert.deepEqual(shown, { type: 'centerline', active: false });
		interaction.toggleConstructionMode();
		assert.deepEqual(shown, { type: 'centerline', active: true });
	});

	it('enables Centerline for drawing when other geometry stays selected', () => {
		const sketch = new SketchDocument();
		const a = sketch.addPoint(new Vec2(0, 0));
		const b = sketch.addPoint(new Vec2(40, 0));
		const line = sketch.addLine(a.id, b.id);
		const circle = sketch.addCircle(a.id, 5);
		const interaction: CanvasInteraction = Object.assign(Object.create(CanvasInteraction.prototype), {
			activeTool: 'line',
			sketch,
			render() {},
		});
		const ctx = interaction.createToolContext();

		sketch.selectEntity(line.id, 'line');
		interaction.setConstructionLineType('centerline');
		assert.equal(ctx.lineType, 'centerline');
		assert.equal(interaction.getEffectiveConstructionState(), true);
		assert.equal(line.lineType, 'solid');
		assert.equal(sketch.isEntitySelected(line.id, 'line'), true);
		interaction.toggleConstructionMode();
		assert.equal(ctx.lineType, 'solid');

		interaction.activeTool = 'select';
		sketch.selectEntity(circle.id, 'circle');
		interaction.setConstructionLineType('cutting_plane');
		assert.equal(ctx.lineType, 'cutting_plane');
		assert.equal(interaction.getEffectiveConstructionState(), true);
		assert.equal(circle.lineType, 'solid');
		interaction.setConstructionLineType('centerline');
		assert.equal(interaction.getEffectiveConstructionState(), true);
		assert.equal(circle.lineType, 'centerline');
		assert.equal(sketch.isEntitySelected(circle.id, 'circle'), true);
	});

	it('LineTool confirms typed length and angle from the popup and resets the next segment', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const tool = new LineTool();
		tool.activate(ctx);
		tool.onMouseDown(makeMouseEvent(10, 20));
		tool.onMouseMove(makeMouseEvent(13, 24));
		assert.equal(tool.popup.getNumericValue('length'), 5);
		assert.equal(tool.popup.getNumericValue('angle'), 53.1);

		tool.popup.setValue('length', '60 / 2');
		tool.popup.setLocked('length', true, true);
		tool.popup.setValue('angle', '0 - 90');
		tool.popup.setLocked('angle', true, true);
		tool.popup.onKeyDown?.({ key: 'Enter', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);

		const [line] = sketch.lines.values();
		const start = sketch.points.get(line.p1Id)!;
		const end = sketch.points.get(line.p2Id)!;
		assert.ok(Vec2.from(start).distanceTo(new Vec2(10, 20)) < 1e-6);
		assert.ok(Vec2.from(end).distanceTo(new Vec2(10, -10)) < 1e-6);
		assert.equal(sketch.getDistanceConstraint(line.p1Id, line.p2Id)?.expression, '60 / 2');
		const angle = [...sketch.constraints.values()].find(c => c instanceof AngleConstraint);
		assert.equal(angle?.targetAngle, 90);
		assert.equal(angle?.sign, -1);
		assert.equal(angle?.expression, '-(0 - 90)');
		assert.equal(tool.popup.isLocked('length'), false);
		assert.equal(tool.popup.isLocked('angle'), false);
		assert.equal(tool.popup.isOpen(), true);

		tool.cancel();
		assert.equal(tool.popup.isOpen(), false);
		assert.equal(sketch.lines.size, 1);
		assert.equal(sketch.undo(), true);
		assert.equal(sketch.lines.size, 0);
	});

	it('CircleTool creates circle and center point', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const circleTool = new CircleTool();
		circleTool.activate(ctx);

		// First click - center point
		circleTool.onMouseDown(makeMouseEvent(50, 50));
		assert.equal(sketch.points.size, 1);
		assert.equal(sketch.circles.size, 0);

		// Move mouse
		circleTool.onMouseMove(makeMouseEvent(80, 50));

		// Second click - radius
		circleTool.onMouseDown(makeMouseEvent(80, 50));
		assert.equal(sketch.circles.size, 1);
		const c = Array.from(sketch.circles.values())[0];
		assert.equal(c.radius, 30);
	});

	it('preserves small circle diameters and clamps the center and two-point modes to 1 mm', () => {
		for (const [mode, scale] of [['center_diameter', 2], ['two_point', 1]] as const) {
			for (const diameter of [4, 0.25]) {
				const sketch = new SketchDocument();
				const { ctx } = createMockContext(sketch);
				const tool = new CircleTool();
				tool.activate(ctx);
				tool.setMode(mode);
				tool.onMouseDown(makeMouseEvent(0, 0));
				const cursor = makeMouseEvent(diameter / scale, 0);
				tool.onMouseMove(cursor);
				const expected = Math.max(1, diameter);
				assert.equal(tool.popup.getNumericValue('radius'), expected);
				tool.onMouseDown(cursor);
				assert.equal([...sketch.circles.values()][0]?.radius, expected / 2);
			}
		}
	});

	for (const kind of ['circle', 'arc'] as const) {
		it(`places a new ${kind} dimension inside toward the final cursor position`, () => {
			const sketch = new SketchDocument();
			const { ctx } = createMockContext(sketch);
			const tool = kind === 'circle' ? new CircleTool() : new ArcTool();
			tool.activate(ctx);
			tool.onMouseDown(makeMouseEvent(0, 0));
			tool.popup.setValue('radius', kind === 'circle' ? 200 : 100);
			tool.popup.setLocked('radius', true);
			if (kind === 'arc') tool.onMouseDown(makeMouseEvent(100, 0));
			tool.onMouseMove(makeMouseEvent(0, 150));
			tool.onMouseDown(makeMouseEvent(0, 150));
			const constraint = [...sketch.constraints.values()].find(c => c instanceof RadiusConstraint)!;
			assert.ok(constraint instanceof RadiusConstraint);
			const anchor = constraint.getLabelAnchor(sketch, ctx.viewport)!;
			assert.ok(Math.abs(anchor.x) < 1e-8);
			assert.ok(anchor.y > 50 && anchor.y < 100);
			assert.ok(constraint.leaderOffset! < 0);
		});
	}

	it('RectangleTool defaults to corner mode and creates 4 points and 4 lines', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool();
		rectTool.activate(ctx);

		assert.equal(rectTool.mode, 'corner');

		rectTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(rectTool.step, 1);
		rectTool.onMouseMove(makeMouseEvent(100, 50));
		rectTool.onMouseDown(makeMouseEvent(100, 50));

		assert.equal(sketch.points.size, 4);
		assert.equal(sketch.lines.size, 4);
		assert.equal(rectTool.step, 0);
	});

	it('RectangleTool creates Center Rectangle with center point, diagonals, and 4 constraints', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('center');
		rectTool.activate(ctx);

		// Click 1: center
		rectTool.onMouseDown(makeMouseEvent(50, 50));
		assert.equal(rectTool.step, 1);

		// Click 2: corner
		rectTool.onMouseMove(makeMouseEvent(100, 80));
		rectTool.onMouseDown(makeMouseEvent(100, 80));

		// 1 center point + 4 corners = 5 points
		assert.equal(sketch.points.size, 5);
		// 4 perimeter lines + 2 diagonal construction lines = 6 lines
		assert.equal(sketch.lines.size, 6);

		const [center, p0, p1, p2, p3] = [...sketch.points.values()];
		const constraints = [...sketch.constraints.values()];
		assert.deepEqual(constraints.map(c => c.type).sort(), ['horizontal', 'midpoint', 'midpoint', 'perpendicular']);

		// Y points up, so p2-p3 is the top side and p3-p0 the left one
		const pointsOf = (type: string) => constraints.filter(c => c.type === type).map(c => new Set(c.entityIds));
		assert.deepEqual(pointsOf('horizontal'), [new Set([p2.id, p3.id])]);
		const perpendicular = constraints.find(c => c instanceof PerpendicularConstraint)!;
		assert.deepEqual(
			new Set([perpendicular.l1P1, perpendicular.l1P2, perpendicular.l2P1, perpendicular.l2P2]),
			new Set([p2.id, p3.id, p0.id])
		);
		assert.deepEqual(pointsOf('midpoint'), [
			new Set([center.id, p0.id, p2.id]),
			new Set([center.id, p1.id, p3.id]),
		]);
	});

	it('Center Rectangle stays an axis-aligned rectangle when a corner is dragged or a side is dimensioned', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('center');
		rectTool.activate(ctx);
		rectTool.onMouseDown(makeMouseEvent(50, 50));
		rectTool.onMouseMove(makeMouseEvent(100, 80));
		rectTool.onMouseDown(makeMouseEvent(100, 80));

		const [center, p0, p1, p2, p3] = [...sketch.points.values()];
		const assertRectangle = () => {
			const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-4, `${a} != ${b}`);
			near(p0.y, p1.y);
			near(p2.y, p3.y);
			near(p0.x, p3.x);
			near(p1.x, p2.x);
			near(center.x, (p0.x + p2.x) / 2);
			near(center.y, (p0.y + p2.y) / 2);
			assert.ok(p1.x - p0.x > 1 && p3.y - p0.y > 1);
		};

		// Only the center position, width and height remain free
		assert.equal(sketch.solve().degreesOfFreedom, 4);

		for (const corner of [p0, p1, p2, p3]) {
			assert.ok(sketch.dragPoint(corner.id, corner.x + 7, corner.y + 4).finalError < 1e-4);
			assertRectangle();
		}

		sketch.addDistanceConstraint(p0.id, p1.id, 60);
		sketch.addDistanceConstraint(p1.id, p2.id, 40);
		assert.equal(sketch.solve().degreesOfFreedom, 2);
		assertRectangle();
		assert.ok(Math.abs(p1.x - p0.x - 60) < 1e-4);
		assert.ok(Math.abs(p2.y - p1.y - 40) < 1e-4);
	});

	it('RectangleTool creates 3-Point Rectangle with parallel and perpendicular constraints', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('three_point');
		rectTool.activate(ctx);

		// Click 1: P1
		rectTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(rectTool.step, 1);

		// Click 2: P2 (base line)
		rectTool.onMouseMove(makeMouseEvent(40, 30));
		rectTool.onMouseDown(makeMouseEvent(40, 30));
		assert.equal(rectTool.step, 2);

		// Click 3: P3 (height)
		rectTool.onMouseMove(makeMouseEvent(10, 70));
		rectTool.onMouseDown(makeMouseEvent(10, 70));

		assert.equal(sketch.points.size, 4);
		assert.equal(sketch.lines.size, 4);

		const parallelConstraints = [...sketch.constraints.values()].filter(c => c instanceof ParallelConstraint);
		const perpConstraints = [...sketch.constraints.values()].filter(c => c instanceof PerpendicularConstraint);

		assert.equal(parallelConstraints.length, 2);
		assert.equal(perpConstraints.length, 1);
		assert.equal(sketch.constraints.size, 3);
		// Position, rotation, width and height remain free
		assert.equal(sketch.solve().degreesOfFreedom, 5);

		const [p0, p1, p2, p3] = [...sketch.points.values()];
		assert.ok(sketch.dragPoint(p2.id, p2.x + 6, p2.y + 9).finalError < 1e-4);
		const base = p1.clone().sub(p0);
		const opposite = p2.clone().sub(p3);
		assert.ok(base.length() > 1);
		assert.ok(base.distanceTo(opposite) < 1e-3);
		assert.ok(Math.abs(base.dot(p2.clone().sub(p1))) / base.length() < 1e-3);
	});

	it('3-Point Rectangle puts the perpendicular constraint at the top-left corner for any drawing order', () => {
		const corners = [new Vec2(0, 0), new Vec2(100, 0), new Vec2(100, 60), new Vec2(0, 60)];
		for (const angle of [0, 0.3, -0.3]) {
			const rotated = corners.map(p => p.clone().rotateAround(new Vec2(), angle));
			for (let start = 0; start < 4; start++) {
				for (const step of [1, 3]) {
					const sketch = new SketchDocument();
					const { ctx } = createMockContext(sketch);
					const rectTool = new RectangleTool('three_point');
					rectTool.activate(ctx);
					for (let i = 0; i < 3; i++) {
						const p = rotated[(start + i * step) % 4];
						rectTool.onMouseMove(makeMouseEvent(p.x, p.y));
						rectTool.onMouseDown(makeMouseEvent(p.x, p.y));
					}

					const c = [...sketch.constraints.values()].find(c => c instanceof PerpendicularConstraint)!;
					const sharedId = [c.l1P1, c.l1P2].find(id => id === c.l2P1 || id === c.l2P2)!;
					// corners[3] is the top-left one: Y points up
					assert.ok(sketch.points.get(sharedId)!.distanceTo(rotated[3]) < 1e-6, `${angle} ${start} ${step}`);
				}
			}
		}
	});

	it('RectangleTool creates Rounded Rectangle with lines, corner arcs and tangent constraints', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('rounded');
		rectTool.activate(ctx);

		// Click 1: corner 1
		rectTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(rectTool.step, 1);

		// Click 2: corner 2
		rectTool.onMouseMove(makeMouseEvent(100, 60));
		rectTool.onMouseDown(makeMouseEvent(100, 60));
		assert.equal(rectTool.step, 2);

		// Click 3: radius
		rectTool.onMouseMove(makeMouseEvent(90, 50));
		rectTool.onMouseDown(makeMouseEvent(90, 50));

		// 4 straight lines + 4 corner arcs = 8 primitives
		assert.equal(sketch.lines.size, 4);
		assert.equal(sketch.arcs.size, 4);

		const tangentConstraints = [...sketch.constraints.values()].filter(c => c instanceof TangentLineCircleConstraint);
		const equalRadiusConstraints = [...sketch.constraints.values()].filter(c => c instanceof EqualRadiusConstraint);

		// 8 tangents (2 per arc)
		assert.equal(tangentConstraints.length, 8);
		// 3 equal radius constraints
		assert.equal(equalRadiusConstraints.length, 3);
	});

	it('RectangleTool creates DistanceConstraints when width and height are locked', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('corner');
		rectTool.activate(ctx);

		rectTool.onMouseDown(makeMouseEvent(0, 0));
		// Lock dimensions
		rectTool.isWidthLocked = true;
		rectTool.width = 120;
		rectTool.isHeightLocked = true;
		rectTool.height = 70;

		rectTool.onMouseMove(makeMouseEvent(50, 40));
		rectTool.onMouseDown(makeMouseEvent(50, 40));

		const distConstraints = [...sketch.constraints.values()].filter(c => c instanceof DistanceConstraint);
		assert.equal(distConstraints.length, 2);

		const widthConstraint = distConstraints.find(c => c.targetDistance === 120);
		const heightConstraint = distConstraints.find(c => c.targetDistance === 70);
		assert.ok(widthConstraint, 'Width distance constraint was added');
		assert.ok(heightConstraint, 'Height distance constraint was added');
		assert.equal(widthConstraint?.orientation, 'aligned');
		assert.equal(heightConstraint?.orientation, 'aligned');
	});

	it('RectangleTool creates RadiusConstraint when radius is locked in rounded mode', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('rounded');
		rectTool.activate(ctx);

		rectTool.onMouseDown(makeMouseEvent(0, 0));
		rectTool.isRadiusLocked = true;
		rectTool.radius = 8.5;

		// When radius is locked, click 2 immediately commits!
		rectTool.onMouseMove(makeMouseEvent(100, 60));
		rectTool.onMouseDown(makeMouseEvent(100, 60));

		assert.equal(sketch.arcs.size, 4);
		const radiusConstraints = [...sketch.constraints.values()].filter(c => c instanceof RadiusConstraint);
		assert.equal(radiusConstraints.length, 1);
		assert.equal(radiusConstraints[0].targetRadius, 8.5);
	});

	it('RectangleTool rounded mode sets radius = 0 and commits regular 2-point rectangle when cursor is pulled outside bounds', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('rounded');
		rectTool.activate(ctx);

		// Click 1: corner 1
		rectTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(rectTool.step, 1);

		// Click 2: corner 2
		rectTool.onMouseMove(makeMouseEvent(100, 60));
		rectTool.onMouseDown(makeMouseEvent(100, 60));
		assert.equal(rectTool.step, 2);

		// Move outside bounds (x > 100 or y > 60 or outside box)
		rectTool.onMouseMove(makeMouseEvent(120, 80));
		assert.equal(rectTool.radius, 0);

		// Click 3 commits with radius = 0 -> should fall back to regular 2-point rectangle
		rectTool.onMouseDown(makeMouseEvent(120, 80));
		assert.equal(rectTool.step, 0);

		// Regular rectangle has 4 points, 4 lines, and 0 arcs
		assert.equal(sketch.points.size, 4);
		assert.equal(sketch.lines.size, 4);
		assert.equal(sketch.arcs.size, 0);
	});

	it('RectangleTool rounded mode pulls radius inward from second corner', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('rounded');
		rectTool.activate(ctx);

		// Click 1: corner 1 (0, 0)
		rectTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(rectTool.step, 1);

		// Click 2: corner 2 (100, 60)
		rectTool.onMouseMove(makeMouseEvent(100, 60));
		rectTool.onMouseDown(makeMouseEvent(100, 60));
		assert.equal(rectTool.step, 2);

		// Move inward from (100, 60) towards (0, 0): e.g. (90, 48)
		// inward pull delta X = 100 - 90 = 10, Y = 60 - 48 = 12 -> radius = min(10, 12) = 10
		rectTool.onMouseMove(makeMouseEvent(90, 48));
		assert.equal(rectTool.radius, 10);

		// Click 3 commits rounded rectangle
		rectTool.onMouseDown(makeMouseEvent(90, 48));
		assert.equal(rectTool.step, 0);

		// Rounded rectangle has 4 straight lines and 4 arcs
		assert.equal(sketch.lines.size, 4);
		assert.equal(sketch.arcs.size, 4);
	});

	it('RectangleTool applies coincident and point-on-line constraints when corners snap to point and line', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);

		// Pre-create an anchor point and an anchor line
		const existingPt = sketch.addPoint({ x: 0, y: 0 });
		const pLineA = sketch.addPoint({ x: 50, y: 0 });
		const pLineB = sketch.addPoint({ x: 50, y: 100 });
		const existingLine = sketch.addLine(pLineA.id, pLineB.id);

		const rectTool = new RectangleTool('corner');
		rectTool.activate(ctx);

		// Click 1: snapped to existingPt
		const snap1 = {
			type: 'point' as const,
			id: existingPt.id,
			worldPos: new Vec2(0, 0),
			screenPos: new Vec2(0, 0),
		};
		rectTool.onMouseDown(makeMouseEvent(0, 0, snap1));
		assert.equal(rectTool.step, 1);

		// Click 2: snapped to existingLine at (50, 40)
		const snap2 = {
			type: 'line' as const,
			id: existingLine.id,
			worldPos: new Vec2(50, 40),
			screenPos: new Vec2(50, 40),
		};
		rectTool.onMouseMove(makeMouseEvent(50, 40, snap2));
		rectTool.onMouseDown(makeMouseEvent(50, 40, snap2));
		assert.equal(rectTool.step, 0);

		// Check constraints created
		const coincidents = [...sketch.constraints.values()].filter(c => c instanceof CoincidentConstraint);
		const pointOnLines = [...sketch.constraints.values()].filter(c => c instanceof PointOnLineConstraint);

		assert.equal(coincidents.length, 1, 'Coincident constraint was applied to corner 1');
		assert.equal(pointOnLines.length, 1, 'PointOnLine constraint was applied to corner 2');
	});

	it('RectangleTool renderPreview renders preview rect without tooltip elements', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('corner');
		rectTool.activate(ctx);
		rectTool.onMouseDown(makeMouseEvent(10, 20));

		const createdElements: any[] = [];
		const origDoc = (globalThis as any).document;
		(globalThis as any).document = {
			...origDoc,
			createElementNS: (_ns: string, tag: string) => {
				const el = { tag, setAttribute: () => {}, style: {}, appendChild: () => {}, textContent: '' };
				return el;
			},
		};

		try {
			const targetGroup = { appendChild: (el: any) => createdElements.push(el) } as any;
			rectTool.renderPreview({
				viewport: ctx.viewport,
				sketch,
				targetGroup,
				cursorScreen: new Vec2(100, 80),
				cursorWorld: new Vec2(100, 80),
				snap: null,
				isConstruction: false,
			});

			assert.ok(createdElements.length > 0);
			const textEls = createdElements.filter(el => el.tag === 'text');
			assert.equal(textEls.length, 0, 'No tooltip text elements created in renderPreview');
		} finally {
			(globalThis as any).document = origDoc;
		}
	});

	it('RectangleTool setMode switches modes and fires onModeChange', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool();
		rectTool.activate(ctx);

		let changedMode: string | null = null;
		rectTool.onModeChange = mode => {
			changedMode = mode;
		};

		rectTool.onMouseDown(makeMouseEvent(0, 0));

		rectTool.setMode('three_point');
		assert.equal(changedMode, 'three_point');
		assert.equal(rectTool.mode, 'three_point');
	});

	it('RectangleTool onKeyDown handles Tab and Enter during drawing', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('corner');
		rectTool.activate(ctx);

		// Before click, Tab does not handle
		let prevented = false;
		const tabBefore = {
			key: 'Tab',
			shiftKey: false,
			preventDefault: () => {
				prevented = true;
			},
		} as unknown as KeyboardEvent;
		assert.equal(rectTool.onKeyDown(tabBefore), undefined);
		assert.equal(prevented, false);

		// Start drawing
		rectTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(rectTool.step, 1);

		// Tab during drawing step 1 handles and calls preventDefault
		let tabPrevented = false;
		const tabDuring = {
			key: 'Tab',
			shiftKey: false,
			preventDefault: () => {
				tabPrevented = true;
			},
		} as unknown as KeyboardEvent;
		const tabHandled = rectTool.onKeyDown(tabDuring);
		assert.equal(tabHandled, true);
		assert.equal(tabPrevented, true);

		// Enter during drawing commits rectangle
		rectTool.width = 150;
		rectTool.height = 90;
		let enterPrevented = false;
		const enterEvent = {
			key: 'Enter',
			preventDefault: () => {
				enterPrevented = true;
			},
		} as unknown as KeyboardEvent;
		const enterHandled = rectTool.onKeyDown(enterEvent);
		assert.equal(enterHandled, true);
		assert.equal(enterPrevented, true);
		assert.equal(rectTool.step, 0);
		assert.equal(sketch.lines.size, 4);
	});

	it('RectangleTool resets locked dimensions so next rectangle moves freely with mouse', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const rectTool = new RectangleTool('corner');
		rectTool.activate(ctx);

		// 1. First rectangle with locked dimensions
		rectTool.onMouseDown(makeMouseEvent(0, 0));
		rectTool.isWidthLocked = true;
		rectTool.width = 200;
		rectTool.isHeightLocked = true;
		rectTool.height = 100;
		rectTool.onMouseDown(makeMouseEvent(200, 100)); // commit

		assert.equal(rectTool.step, 0);
		assert.equal(rectTool.isWidthLocked, false, 'Width lock was reset after commit');
		assert.equal(rectTool.isHeightLocked, false, 'Height lock was reset after commit');

		// 2. Second rectangle should NOT be locked and follow mouse
		rectTool.onMouseDown(makeMouseEvent(10, 10));
		assert.equal(rectTool.step, 1);
		assert.equal(rectTool.isWidthLocked, false, 'Width lock is false at step 1');
		assert.equal(rectTool.isHeightLocked, false, 'Height lock is false at step 1');

		rectTool.onMouseMove(makeMouseEvent(60, 40));
		assert.equal(rectTool.width, 50, 'Width updated dynamically with mouse delta');
		assert.equal(rectTool.height, 30, 'Height updated dynamically with mouse delta');

		rectTool.onMouseDown(makeMouseEvent(60, 40)); // commit second rectangle
		assert.equal(rectTool.step, 0);
		assert.equal(sketch.lines.size, 8);
	});

	it('ArcTool creates centerpoint arc in center mode', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const arcTool = new ArcTool('center');
		arcTool.activate(ctx);

		// Click 1: center
		arcTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(sketch.points.size, 1);

		// Click 2: start point
		arcTool.onMouseDown(makeMouseEvent(50, 0));
		assert.equal(sketch.points.size, 2);

		// Move and click 3: end point
		arcTool.onMouseMove(makeMouseEvent(0, 50));
		arcTool.onMouseDown(makeMouseEvent(0, 50));

		assert.equal(sketch.arcs.size, 1);
		assert.equal(sketch.points.size, 3);
	});

	it('EllipseTool creates ellipse and elliptical arc and supports setMode', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const ellipseTool = new EllipseTool();
		ellipseTool.activate(ctx);

		assert.equal(ellipseTool.id, 'ellipse');
		assert.equal(ellipseTool.mode, 'ellipse');

		ellipseTool.onMouseDown(makeMouseEvent(0, 0));
		ellipseTool.onMouseDown(makeMouseEvent(40, 0));
		ellipseTool.onMouseMove(makeMouseEvent(0, 20));
		ellipseTool.onMouseDown(makeMouseEvent(0, 20));

		assert.equal(sketch.ellipses.size, 1);
		assert.equal(sketch.points.size, 3);

		// Switch mode to elliptical_arc
		const modeEvents: string[] = [];
		ellipseTool.onModeChange = m => modeEvents.push(m);
		ellipseTool.setMode('elliptical_arc');
		assert.equal(ellipseTool.mode, 'elliptical_arc');
		assert.deepEqual(modeEvents, ['elliptical_arc']);

		ellipseTool.onMouseDown(makeMouseEvent(100, 100));
		ellipseTool.onMouseDown(makeMouseEvent(160, 100));
		ellipseTool.onMouseDown(makeMouseEvent(100, 130));
		ellipseTool.onMouseDown(makeMouseEvent(160, 100));
		ellipseTool.onMouseMove(makeMouseEvent(100, 130));
		ellipseTool.onMouseDown(makeMouseEvent(100, 130));

		assert.equal(sketch.ellipticalArcs.size, 1);
	});

	it('SplineTool finishes fit and control splines with Enter when enough points are placed', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const splineTool = new SplineTool('fit');
		const selectedTools: string[] = [];
		ctx.setTool = tool => {
			selectedTools.push(tool);
		};
		splineTool.activate(ctx);
		const interaction: CanvasInteraction = Object.assign(Object.create(CanvasInteraction.prototype), {
			activeTool: splineTool.id,
			activeToolInstance: splineTool,
			sketch,
		});
		const pressEnter = (code: 'Enter' | 'NumpadEnter') => {
			let prevented = false;
			interaction.handleKeyDown({
				key: 'Enter',
				code,
				preventDefault: () => {
					prevented = true;
				},
			} as KeyboardEvent);
			assert.ok(prevented);
		};

		assert.equal(splineTool.id, 'spline');
		assert.equal(splineTool.mode, 'fit');

		splineTool.onMouseDown(makeMouseEvent(0, 0));
		pressEnter('Enter');
		assert.equal(splineTool.pointCount, 1);
		assert.equal(sketch.splines.size, 0);
		splineTool.onMouseDown(makeMouseEvent(50, 50));
		pressEnter('Enter');
		assert.equal(splineTool.pointCount, 0);
		assert.equal(sketch.splines.size, 1);

		// Switch mode to control
		const modeEvents: string[] = [];
		splineTool.onModeChange = m => modeEvents.push(m);
		splineTool.setMode('control');
		assert.equal(splineTool.mode, 'control');
		assert.deepEqual(modeEvents, ['control']);

		for (const count of [2, 3, 4]) {
			for (let i = 0; i < count; i++) {
				splineTool.onMouseDown(makeMouseEvent(30 * i, 100 * count));
			}
			pressEnter('NumpadEnter');
			assert.equal(splineTool.pointCount, 0);
			assert.equal(Array.from(sketch.splines.values()).at(-1)?.pointIds.length, count);
		}
		assert.equal(sketch.splines.size, 4);
		assert.deepEqual(selectedTools, ['select', 'select', 'select', 'select']);
	});

	it('undo and redo spline creation include new points and preserve reused points', () => {
		for (const mode of ['fit', 'control'] as const) {
			const sketch = new SketchDocument();
			const existing = sketch.addPoint(new Vec2(10, 10));
			const before = sketch.takeSnapshot();
			const { ctx } = createMockContext(sketch);
			const tool = new SplineTool(mode);
			tool.activate(ctx);
			const first = makeMouseEvent(10, 10);
			first.snap = { type: 'point', id: existing.id, worldPos: new Vec2(10, 10), screenPos: new Vec2(10, 10) };
			tool.onMouseDown(first);
			assert.ok(tool.undoPoint());
			assert.ok(sketch.points.has(existing.id));
			assert.ok(tool.redoPoint());
			tool.onMouseDown(makeMouseEvent(50, 50));
			assert.ok(tool.undoPoint());
			assert.ok(tool.redoPoint());
			tool.commit();
			const completed = sketch.takeSnapshot();
			assert.equal(sketch.splines.size, 1);
			assert.ok(sketch.undo());
			assert.deepEqual(sketch.takeSnapshot(), before);
			assert.ok(sketch.redo());
			assert.deepEqual(sketch.takeSnapshot(), completed);
		}
	});

	it('cancelling spline creation rolls back its points and retains point redo while drawing', () => {
		const sketch = new SketchDocument();
		const existing = sketch.addPoint(new Vec2(10, 10));
		const before = sketch.takeSnapshot();
		const { ctx } = createMockContext(sketch);
		const tool = new SplineTool();
		tool.activate(ctx);
		tool.onMouseDown(makeMouseEvent(50, 50));
		assert.ok(tool.isBusy());
		assert.ok(tool.undoPoint());
		assert.ok(tool.isBusy());
		assert.ok(tool.redoPoint());
		tool.cancel();
		assert.equal(tool.isBusy(), false);
		assert.deepEqual(sketch.takeSnapshot(), before);
		assert.ok(sketch.undo());
		assert.equal(sketch.points.has(existing.id), false);
	});

	it('renderPreview calls preview visual rendering on targetGroup', () => {
		const lineTool = new LineTool();
		const createdElements: any[] = [];
		const origDoc = (globalThis as any).document;
		(globalThis as any).document = {
			createElementNS: (_ns: string, tag: string) => {
				const el = { tag, setAttribute: () => {}, style: {}, appendChild: () => {} };
				return el;
			},
		};

		try {
			const sketch = new SketchDocument();
			const { ctx } = createMockContext(sketch);
			lineTool.activate(ctx);
			lineTool.onMouseDown(makeMouseEvent(10, 20));

			const targetGroup = { appendChild: (el: any) => createdElements.push(el) } as any;
			lineTool.renderPreview({
				viewport: ctx.viewport,
				sketch,
				targetGroup,
				cursorScreen: new Vec2(100, 20),
				cursorWorld: new Vec2(100, 20),
				snap: null,
				isConstruction: false,
			});

			assert.deepEqual(
				createdElements.map(el => el.tag),
				['line']
			);
		} finally {
			(globalThis as any).document = origDoc;
		}
	});

	it('TrimTool renderPreview renders preview before trim and clears preview after trim at same cursor', () => {
		const createdElements: any[] = [];
		const origDoc = (globalThis as any).document;
		(globalThis as any).document = {
			createElementNS: (_ns: string, tag: string) => {
				const el = { tag, setAttribute: () => {}, style: {}, appendChild: () => {} };
				return el;
			},
		};

		try {
			const sketch = new SketchDocument();
			// Create cross: line1 horizontal (0, 50)-(100, 50), line2 vertical (50, 0)-(50, 100)
			const p1 = sketch.addPoint({ x: 0, y: 50 });
			const p2 = sketch.addPoint({ x: 100, y: 50 });
			sketch.addLine(p1.id, p2.id);

			const p3 = sketch.addPoint({ x: 50, y: 0 });
			const p4 = sketch.addPoint({ x: 50, y: 100 });
			sketch.addLine(p3.id, p4.id);

			const { ctx } = createMockContext(sketch);
			ctx.findTrimTarget = (screen: Vec2) => {
				for (const line of sketch.lines.values()) {
					const pt1 = sketch.points.get(line.p1Id)!;
					const pt2 = sketch.points.get(line.p2Id)!;
					if (Math.abs(screen.y - 50) < 5 && screen.x >= Math.min(pt1.x, pt2.x) && screen.x <= Math.max(pt1.x, pt2.x)) {
						return line.toGeoCurve(sketch);
					}
				}
				return null;
			};

			const trimTool = new TrimTool();
			trimTool.activate(ctx);

			const targetGroup = {
				elements: [] as any[],
				appendChild(el: any) {
					this.elements.push(el);
				},
				clear() {
					this.elements = [];
				},
			};

			// Before trim at (20, 50): preview renders candidate
			trimTool.renderPreview({
				viewport: ctx.viewport,
				sketch,
				targetGroup: targetGroup as any,
				cursorScreen: new Vec2(20, 50),
				cursorWorld: new Vec2(20, 50),
				snap: null,
				isConstruction: false,
			});
			assert.ok(targetGroup.elements.length > 0, 'Preview should render before trim');

			// Apply trim at (20, 50)
			trimTool.onMouseDown(makeMouseEvent(20, 50));

			// After trim at same cursor (20, 50), targetGroup is cleared and renderPreview called again
			targetGroup.clear();
			trimTool.renderPreview({
				viewport: ctx.viewport,
				sketch,
				targetGroup: targetGroup as any,
				cursorScreen: new Vec2(20, 50),
				cursorWorld: new Vec2(20, 50),
				snap: null,
				isConstruction: false,
			});
			assert.equal(targetGroup.elements.length, 0, 'Preview should be empty after trimmed segment is removed');
		} finally {
			(globalThis as any).document = origDoc;
		}
	});

	it('ArcTool defaults to center mode', () => {
		const arcTool = new ArcTool();
		assert.equal(arcTool.mode, 'center');
	});

	it('ArcTool creates 3-point arc in three_point mode', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const arcTool = new ArcTool('three_point');
		arcTool.activate(ctx);

		assert.equal(arcTool.mode, 'three_point');

		// Click 1: start point (0, 0)
		arcTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(sketch.points.size, 1);
		assert.equal(arcTool.step, 1);

		// Click 2: end point (100, 0)
		arcTool.onMouseDown(makeMouseEvent(100, 0));
		assert.equal(sketch.points.size, 2);
		assert.equal(arcTool.step, 2);

		// Click 3: bulge point (50, 50)
		arcTool.onMouseDown(makeMouseEvent(50, 50));
		assert.equal(sketch.arcs.size, 1);
		assert.equal(sketch.points.size, 3);
		assert.equal(arcTool.step, 0);

		const arc = Array.from(sketch.arcs.values())[0];
		assert.equal(arc.startPointId, Array.from(sketch.points.keys())[0]);
		assert.equal(arc.endPointId, Array.from(sketch.points.keys())[1]);
	});

	it('ArcTool creates tangent arc connected to line and applies tangent constraint', () => {
		const sketch = new SketchDocument();
		// Add horizontal line from (0, 0) to (50, 0)
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 50, y: 0 });
		sketch.addLine(p1.id, p2.id);

		const { ctx } = createMockContext(sketch);
		const arcTool = new ArcTool('tangent');
		arcTool.activate(ctx);

		// Click 1 on line endpoint p2 (50, 0)
		const snapP2 = { type: 'point', id: p2.id, worldPos: new Vec2(50, 0), screenPos: new Vec2(50, 0) };
		arcTool.onMouseDown(makeMouseEvent(50, 0, snapP2));
		assert.equal(arcTool.step, 1);

		// Click 2 to create tangent arc ending at (80, 30)
		arcTool.onMouseDown(makeMouseEvent(80, 30));
		assert.equal(sketch.arcs.size, 1);
		assert.equal(arcTool.step, 0);

		const arc = Array.from(sketch.arcs.values())[0];
		assert.equal(arc.startPointId, p2.id);

		// Verify TangentLineCircleConstraint was applied
		const tangConstraint = Array.from(sketch.constraints.values()).find(
			c => c instanceof TangentLineCircleConstraint
		) as TangentLineCircleConstraint | undefined;
		assert.ok(tangConstraint, 'TangentLineCircleConstraint must be applied between line and arc');
		assert.equal(tangConstraint.circleId, arc.id);
		assert.equal(tangConstraint.circleCenterId, arc.centerId);

		// Verify sketch solves cleanly with tangency
		sketch.solve();
		assert.notEqual(sketch.lastSolverResult?.status, 'OVER_CONSTRAINED');
	});

	it('ArcTool creates tangent arc connected to another arc and applies tangent constraint', () => {
		const sketch = new SketchDocument();
		// Add first arc centered at (0, 0) with radius 50 from (50, 0) to (0, 50)
		const cPt = sketch.addPoint({ x: 0, y: 0 });
		const sPt = sketch.addPoint({ x: 50, y: 0 });
		const ePt = sketch.addPoint({ x: 0, y: 50 });
		sketch.addArc(cPt.id, sPt.id, ePt.id, 50, false);

		const { ctx } = createMockContext(sketch);
		const arcTool = new ArcTool('tangent');
		arcTool.activate(ctx);

		// Click 1 on arc1 endpoint ePt (0, 50)
		const snapEPt = { type: 'point', id: ePt.id, worldPos: new Vec2(0, 50), screenPos: new Vec2(0, 50) };
		arcTool.onMouseDown(makeMouseEvent(0, 50, snapEPt));
		assert.equal(arcTool.step, 1);

		// Click 2 to create tangent arc ending at (-30, 80)
		arcTool.onMouseDown(makeMouseEvent(-30, 80));
		assert.equal(sketch.arcs.size, 2);
		assert.equal(arcTool.step, 0);

		// Verify TangentCircleCircleConstraint was applied
		const tangConstraint = Array.from(sketch.constraints.values()).find(
			c => c instanceof TangentCircleCircleConstraint
		) as TangentCircleCircleConstraint | undefined;
		assert.ok(tangConstraint, 'TangentCircleCircleConstraint must be applied between the two arcs');
	});

	it('Tangent uses the Point on Line equation for a shared arc endpoint', () => {
		const sketch = new SketchDocument();
		const center1 = sketch.addPoint({ x: 0, y: 0 });
		const center2 = sketch.addPoint({ x: 6, y: 0 });
		const shared = sketch.addPoint({ x: 10, y: 0 });
		const end1 = sketch.addPoint({ x: 0, y: 10 });
		const end2 = sketch.addPoint({ x: 6, y: 4 });
		const arc1 = sketch.addArc(center1.id, end1.id, shared.id, 10);
		const arc2 = sketch.addArc(center2.id, shared.id, end2.id, 4);

		const constraint = sketch.addTangentConstraint(arc1.id, arc2.id);
		assert.ok(constraint instanceof TangentCircleCircleConstraint);
		assert.equal(constraint.sharedPointId, shared.id);
		assert.equal(constraint.getEquationsCount(), 1);
		assert.equal(shared.x, 10);

		const pointOnLine = new PointOnLineConstraint('test', shared.id, center1.id, center2.id);
		const params = new Map([
			[`${center1.id}.x`, 0],
			[`${center1.id}.y`, 0],
			[`${center2.id}.x`, 6],
			[`${center2.id}.y`, 0],
			[`${shared.id}.x`, 10],
			[`${shared.id}.y`, 2],
			[`${arc1.id}.r`, 15],
			[`${arc2.id}.r`, 4],
		]);
		assert.deepEqual(constraint.evaluate(params), pointOnLine.evaluate(params));
	});

	it('ArcTool creates tangent arc with sweep angle > 180 degrees without flipping sides', () => {
		const sketch = new SketchDocument();
		// Horizontal line from (0, 0) to (50, 0)
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 50, y: 0 });
		sketch.addLine(p1.id, p2.id);

		const { ctx } = createMockContext(sketch);
		const arcTool = new ArcTool('tangent');
		arcTool.activate(ctx);

		// Click 1 on line endpoint p2 (50, 0), tangentDir is (1, 0)
		const snapP2 = { type: 'point', id: p2.id, worldPos: new Vec2(50, 0), screenPos: new Vec2(50, 0) };
		arcTool.onMouseDown(makeMouseEvent(50, 0, snapP2));
		assert.equal(arcTool.step, 1);

		// Click 2 at (20, -30) - this is behind p2.x (20 < 50), creating an arc with sweep angle ~270 deg
		arcTool.onMouseDown(makeMouseEvent(20, -30));
		assert.equal(sketch.arcs.size, 1);
		assert.equal(arcTool.step, 0);

		const arc = Array.from(sketch.arcs.values())[0];
		assert.equal(arc.startPointId, p2.id);

		const centerPt = sketch.points.get(arc.centerId)!;
		assert.ok(Math.abs(centerPt.x - 50) < 1e-3, 'Center X must match tangent start X');
		assert.ok(Math.abs(centerPt.y - -30) < 1e-3, 'Center Y must be -30');
		const endPt = sketch.points.get(arc.endPointId)!;
		assert.ok(Math.abs(endPt.x - 20) < 1e-3, 'End point X must be 20');
		assert.ok(Math.abs(endPt.y - -30) < 1e-3, 'End point Y must be -30');

		sketch.solve();
		assert.notEqual(sketch.lastSolverResult?.status, 'OVER_CONSTRAINED');
	});

	it('ArcTool setMode switches mode, cancels active steps and fires onStateChange', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const arcTool = new ArcTool('three_point');
		arcTool.activate(ctx);

		let stateChangeCount = 0;
		arcTool.onStateChange = () => {
			stateChangeCount++;
		};

		// Step 1
		arcTool.onMouseDown(makeMouseEvent(10, 10));
		assert.equal(arcTool.step, 1);

		// Switch mode to 'center'
		arcTool.setMode('center');
		assert.equal(arcTool.mode, 'center');
		assert.equal(arcTool.step, 0, 'Switching mode must cancel pending steps');
		assert.ok(stateChangeCount > 0, 'onStateChange must be called on mode switch');
	});

	it('ArcTool triggers onModeChange when switching arc modes', () => {
		const arcTool = new ArcTool('center');
		const modeEvents: string[] = [];
		arcTool.onModeChange = mode => {
			modeEvents.push(mode);
		};

		arcTool.setMode('three_point');
		arcTool.setMode('tangent');
		arcTool.setMode('center');

		assert.deepEqual(modeEvents, ['three_point', 'tangent', 'center']);
	});

	it('CanvasInteraction handleKeyDown switches Rectangle modes with Alt+1..4', () => {
		const switchedModes: string[] = [];
		let prevented = 0;
		const rectTool = new RectangleTool();
		(rectTool.sidebarPanel as any).options.onSelectMode = (mode: string) => {
			switchedModes.push(mode);
		};
		const fakeInteraction = {
			isMac: false,
			activeTool: 'rectangle',
			activeToolInstance: rectTool,
		};

		const makeAltKey = (code: string, key: string) =>
			({
				altKey: true,
				ctrlKey: false,
				metaKey: false,
				code,
				key,
				preventDefault: () => {
					prevented++;
				},
			}) as any;

		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit1', '1'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit2', '2'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit3', '3'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit4', '4'));

		assert.deepEqual(switchedModes, ['corner', 'center', 'three_point', 'rounded']);
		assert.equal(prevented, 4);
	});

	it('CanvasInteraction handleKeyDown switches Arc modes with Alt+1..3', () => {
		const switchedModes: string[] = [];
		let prevented = 0;
		const arcTool = new ArcTool();
		(arcTool.sidebarPanel as any).options.onSelectMode = (mode: string) => {
			switchedModes.push(mode);
		};
		const fakeInteraction = {
			isMac: false,
			activeTool: 'arc',
			activeToolInstance: arcTool,
		};

		const makeAltKey = (code: string, key: string) =>
			({
				altKey: true,
				ctrlKey: false,
				metaKey: false,
				code,
				key,
				preventDefault: () => {
					prevented++;
				},
			}) as any;

		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit1', '1'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit2', '2'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit3', '3'));

		assert.deepEqual(switchedModes, ['center', 'three_point', 'tangent']);
		assert.equal(prevented, 3);
	});

	it('CanvasInteraction handleKeyDown works on macOS Option key with special characters', () => {
		const switchedModes: string[] = [];
		const rectTool = new RectangleTool();
		(rectTool.sidebarPanel as any).options.onSelectMode = (mode: string) => {
			switchedModes.push(mode);
		};
		const fakeInteraction = {
			isMac: true,
			activeTool: 'rectangle',
			activeToolInstance: rectTool,
		};

		// On macOS, Option+1..4 produces characters like ¡, ™, £, ¢ while code is Digit1..4
		const makeMacOptionKey = (code: string, key: string) =>
			({
				altKey: true,
				ctrlKey: false,
				metaKey: false,
				code,
				key,
				preventDefault: () => {},
			}) as any;

		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeMacOptionKey('Digit1', '¡'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeMacOptionKey('Digit2', '™'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeMacOptionKey('Digit3', '£'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeMacOptionKey('Digit4', '¢'));

		assert.deepEqual(switchedModes, ['corner', 'center', 'three_point', 'rounded']);
	});

	it('CircularPatternTool cancel resets state without calling ctx.setTool', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		let setToolCalls = 0;
		ctx.setTool = () => {
			setToolCalls++;
		};

		const tool = new CircularPatternTool();
		tool.activate(ctx);
		assert.ok(tool.state);

		tool.cancel();
		assert.equal(tool.state, null);
		assert.equal(setToolCalls, 0, 'cancel() must not call ctx.setTool');
	});

	it('MirrorTool cancel resets state without calling ctx.setTool', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		let setToolCalls = 0;
		ctx.setTool = () => {
			setToolCalls++;
		};

		const tool = new MirrorTool();
		tool.activate(ctx);
		assert.ok(tool.state);

		tool.cancel();
		assert.equal(tool.state, null);
		assert.equal(setToolCalls, 0, 'cancel() must not call ctx.setTool');
	});

	it('RectangularPatternTool cancel resets state without calling ctx.setTool', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		let setToolCalls = 0;
		ctx.setTool = () => {
			setToolCalls++;
		};

		const tool = new RectangularPatternTool();
		tool.activate(ctx);
		assert.ok(tool.state);

		tool.cancel();
		assert.equal(tool.state, null);
		assert.equal(setToolCalls, 0, 'cancel() must not call ctx.setTool');
	});

	it('SlotTool creates Center to Center Slot with construction axis line, 2 side lines, 2 end-cap arcs, and tangent/equal constraints', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const slotTool = new SlotTool('center_to_center');
		slotTool.activate(ctx);

		assert.equal(slotTool.mode, 'center_to_center');

		// Click 1: first arc center (0, 0)
		slotTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(slotTool.step, 1);

		// Click 2: second arc center (80, 0)
		slotTool.onMouseMove(makeMouseEvent(80, 0));
		slotTool.onMouseDown(makeMouseEvent(80, 0));
		assert.equal(slotTool.step, 2);

		// Click 3: slot radius = 15 (cursor at (80, 15))
		slotTool.onMouseMove(makeMouseEvent(80, 15));
		assert.equal(slotTool.radius, 15);
		slotTool.onMouseDown(makeMouseEvent(80, 15));
		assert.equal(slotTool.step, 0);

		// 2 centers + 4 tangent points = 6 points
		assert.equal(sketch.points.size, 6);
		// 2 straight side lines + 1 construction axis line = 3 lines
		assert.equal(sketch.lines.size, 3);
		const constructionLines = [...sketch.lines.values()].filter(l => l.isConstruction);
		assert.equal(constructionLines.length, 1);
		// 2 end-cap arcs
		assert.equal(sketch.arcs.size, 2);

		const tangents = [...sketch.constraints.values()].filter(c => c instanceof TangentLineCircleConstraint);
		const equalRadii = [...sketch.constraints.values()].filter(c => c instanceof EqualRadiusConstraint);
		assert.equal(tangents.length, 4);
		assert.equal(equalRadii.length, 1);
	});

	it('SlotTool locking distance fixes length while waiting for direction click, and locking radius on step 2 finishes immediately without mouse click', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const slotTool = new SlotTool('center_to_center');
		slotTool.activate(ctx);

		// Click 1: first center at (0, 0)
		slotTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(slotTool.step, 1);

		// Lock distance to 100 in popup -> stays on step 1 waiting for direction click
		slotTool.lockDistance(100);
		assert.equal(slotTool.step, 1);
		assert.equal(slotTool.isDistanceLocked, true);

		// Move mouse along (3, 4) direction -> click 2 sets direction at distance 100 -> (60, 80)
		slotTool.onMouseMove(makeMouseEvent(30, 40));
		slotTool.onMouseDown(makeMouseEvent(30, 40));
		assert.equal(slotTool.step, 2);

		// Now on step 2 (radius gizmo): lock radius to 12 -> immediately finishes slot without waiting for mouse click!
		slotTool.lockRadius(12);
		assert.equal(slotTool.step, 0);
		assert.equal(sketch.arcs.size, 2);

		const distConstraints = [...sketch.constraints.values()].filter(c => c instanceof DistanceConstraint);
		const radConstraints = [...sketch.constraints.values()].filter(c => c instanceof RadiusConstraint);
		assert.equal(distConstraints.length, 1);
		assert.equal(distConstraints[0].targetDistance, 100);
		assert.equal(radConstraints.length, 1);
		assert.equal(radConstraints[0].targetRadius, 12);
	});

	it('SlotTool creates Center Point Slot with MidpointConstraint and DistanceConstraint between center point and arc center', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const slotTool = new SlotTool('center_point');
		slotTool.activate(ctx);

		// Click 1: slot center point M at (50, 50)
		slotTool.onMouseDown(makeMouseEvent(50, 50));
		assert.equal(slotTool.step, 1);

		// Lock both distance (40) and radius (10) before clicking direction
		slotTool.lockDistance(40);
		slotTool.lockRadius(10);
		assert.equal(slotTool.step, 1);

		// Click 2: sets direction along +X -> since radius is already locked, immediately finishes!
		slotTool.onMouseMove(makeMouseEvent(100, 50));
		slotTool.onMouseDown(makeMouseEvent(100, 50));
		assert.equal(slotTool.step, 0);

		// 1 midpoint + 2 arc centers + 4 tangent points = 7 points
		assert.equal(sketch.points.size, 7);
		assert.equal(sketch.lines.size, 3);
		assert.equal(sketch.arcs.size, 2);

		const midConstraints = [...sketch.constraints.values()].filter(c => c instanceof MidpointConstraint);
		const distConstraints = [...sketch.constraints.values()].filter(c => c instanceof DistanceConstraint);
		const radConstraints = [...sketch.constraints.values()].filter(c => c instanceof RadiusConstraint);
		assert.equal(midConstraints.length, 1);
		assert.equal(distConstraints.length, 1);
		assert.equal(distConstraints[0].targetDistance, 40);
		assert.equal(radConstraints.length, 1);
		assert.equal(radConstraints[0].targetRadius, 10);
	});

	it('SlotTool creates Overall Slot with outer edge points and DistanceConstraint on full length L', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const slotTool = new SlotTool('overall');
		slotTool.activate(ctx);

		// Click 1: first outer edge (0, 0)
		slotTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(slotTool.step, 1);

		// Lock overall length to 120
		slotTool.lockDistance(120);

		// Click 2: direction along +X -> second outer edge at (120, 0)
		slotTool.onMouseMove(makeMouseEvent(120, 0));
		slotTool.onMouseDown(makeMouseEvent(120, 0));
		assert.equal(slotTool.step, 2);

		// Lock radius to 20 -> immediately commits without waiting for mouse click!
		slotTool.lockRadius(20);
		assert.equal(slotTool.step, 0);

		// 2 outer edge points + 2 arc centers + 4 tangent points = 8 points
		assert.equal(sketch.points.size, 8);
		assert.equal(sketch.arcs.size, 2);

		// Arc centers should be at (20, 0) and (100, 0) (since L=120, R=20 -> center-to-center = 80)
		const pts = [...sketch.points.values()];
		assert.ok(pts.some(p => Math.abs(p.x - 20) < 1e-3 && Math.abs(p.y) < 1e-3));
		assert.ok(pts.some(p => Math.abs(p.x - 100) < 1e-3 && Math.abs(p.y) < 1e-3));

		const ptOnCircles = [...sketch.constraints.values()].filter(c => c instanceof PointOnCircleConstraint);
		const ptOnLines = [...sketch.constraints.values()].filter(c => c instanceof PointOnLineConstraint);
		const distConstraints = [...sketch.constraints.values()].filter(c => c instanceof DistanceConstraint);
		assert.equal(ptOnCircles.length, 2);
		assert.equal(ptOnLines.length, 2);
		assert.equal(distConstraints.length, 1);
		assert.equal(distConstraints[0].targetDistance, 120);
	});

	it('SlotTool creates 3-Point Arc Slot without radial construction lines, supports locking distance, and keeps final radius undefined until cursor move or input', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const slotTool = new SlotTool('three_point_arc');
		slotTool.activate(ctx);

		// Click 1: start center (50, 0)
		slotTool.onMouseDown(makeMouseEvent(50, 0));
		assert.equal(slotTool.step, 1);
		assert.equal(slotTool.radius, null);
		assert.equal(slotTool.popup.isRadiusVisible(), false);
		assert.equal(slotTool.shouldSnap(), true);

		// Lock chord distance between C1 and C2 to 50 * sqrt(2)
		const chordLen = 50 * Math.SQRT2;
		slotTool.lockDistance(chordLen);
		assert.equal(slotTool.isDistanceLocked, true);

		// Click 2: direction toward (0, 50) -> C2 placed at (0, 50)
		slotTool.onMouseMove(makeMouseEvent(0, 50));
		slotTool.onMouseDown(makeMouseEvent(0, 50));
		assert.equal(slotTool.step, 2);
		assert.equal(slotTool.radius, null);
		assert.equal(slotTool.popup.isRadiusVisible(), false);
		assert.equal(slotTool.shouldSnap(), false);

		// Click 3: mid point on arc of radius 50 centered at (0, 0) -> (50 * cos(45), 50 * sin(45))
		const midVal = 50 * Math.SQRT1_2;
		slotTool.onMouseMove(makeMouseEvent(midVal, midVal));
		slotTool.onMouseDown(makeMouseEvent(midVal, midVal));
		assert.equal(slotTool.step, 3);
		// Upon entering final radius step, radius is still null (undefined) until mouse moves or value is entered, and radius input is now visible
		assert.equal(slotTool.radius, null);
		assert.equal(slotTool.popup.isRadiusVisible(), true);
		assert.equal(slotTool.shouldSnap(), false);

		// Lock radius to 8 on step 3 -> immediately commits without waiting for mouse click!
		slotTool.lockRadius(8);
		assert.equal(slotTool.step, 0);

		// 1 center + 2 cap centers + 4 tangent points = 7 points
		assert.equal(sketch.points.size, 7);
		// NO radial construction lines!
		assert.equal(sketch.lines.size, 0);
		// 1 construction centerline arc + 4 boundary arcs = 5 arcs
		assert.equal(sketch.arcs.size, 5);

		const circleTangents = [...sketch.constraints.values()].filter(c => c instanceof TangentCircleCircleConstraint);
		const equalRadii = [...sketch.constraints.values()].filter(c => c instanceof EqualRadiusConstraint);
		const distConstraints = [...sketch.constraints.values()].filter(c => c instanceof DistanceConstraint);
		const radConstraints = [...sketch.constraints.values()].filter(c => c instanceof RadiusConstraint);
		assert.equal(circleTangents.length, 4);
		// The tangents already make the caps equal, so changing one radius changes both
		assert.equal(equalRadii.length, 0);
		radConstraints[0].targetRadius = 12;
		assert.ok(sketch.solve().finalError < 1e-6);
		const [centerArc, outerArc, innerArc, cap1, cap2] = [...sketch.arcs.values()];
		assert.ok(Math.abs(cap1.radius - 12) < 1e-4 && Math.abs(cap2.radius - 12) < 1e-4);
		assert.ok(Math.abs(outerArc.radius - centerArc.radius - 12) < 1e-4);
		assert.ok(Math.abs(centerArc.radius - innerArc.radius - 12) < 1e-4);
		radConstraints[0].targetRadius = 8;
		assert.equal(distConstraints.length, 1);
		assert.ok(Math.abs(distConstraints[0].targetDistance - chordLen) < 1e-3);
		assert.equal(radConstraints.length, 1);
		assert.equal(radConstraints[0].targetRadius, 8);
	});

	it('SlotTool Center Point Arc Slot supports locking arc radius, angle, and slot radius without radial construction lines', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const slotTool = new SlotTool('center_point_arc');
		slotTool.activate(ctx);

		// Click 1: arc center O at (0, 0)
		slotTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(slotTool.step, 1);
		assert.equal(slotTool.popup.isRadiusVisible(), false);

		// Lock arc radius to 60 on step 1
		slotTool.lockDistance(60);
		assert.equal(slotTool.isDistanceLocked, true);

		// Click 2: direction along +X -> start point C1 placed at (60, 0) with arcRadius = 60
		slotTool.onMouseMove(makeMouseEvent(30, 0));
		slotTool.onMouseDown(makeMouseEvent(30, 0));
		assert.equal(slotTool.step, 2);
		assert.equal(slotTool.popup.isRadiusVisible(), false);

		// Move mouse into first quadrant to indicate CCW sweep, then lock angle to 90 deg:
		// Must immediately advance from step 2 (angle gizmo) to step 3 (radius gizmo) without mouse click!
		slotTool.onMouseMove(makeMouseEvent(40, 40));
		slotTool.lockAngle(90);
		assert.equal(slotTool.step, 3);
		assert.equal(slotTool.radius, null);
		assert.equal(slotTool.popup.isRadiusVisible(), true);
		assert.equal(slotTool.shouldSnap(), false);

		// Verify snapping is ignored on the radius step even if a snap point is present in the event
		const snappedEvt = makeMouseEvent(0, 72);
		snappedEvt.snap = { type: 'point', worldPos: new Vec2(0, 100), screenPos: { x: 0, y: 100 } };
		snappedEvt.effectiveWorld = { x: 0, y: 100 };
		slotTool.onMouseMove(snappedEvt);
		assert.equal(slotTool.radius, 12);

		// Now lock radius to 10 -> immediately finishes arc slot without mouse click!
		slotTool.lockRadius(10);
		assert.equal(slotTool.step, 0);

		assert.equal(sketch.points.size, 7);
		// NO radial construction lines!
		assert.equal(sketch.lines.size, 0);
		assert.equal(sketch.arcs.size, 5);
		assert.ok(![...sketch.constraints.values()].some(c => c instanceof EqualRadiusConstraint));

		const angleConstraints = [...sketch.constraints.values()].filter(c => c instanceof AngleConstraint);
		const radConstraints = [...sketch.constraints.values()].filter(c => c instanceof RadiusConstraint);
		assert.equal(angleConstraints.length, 1);
		assert.equal(angleConstraints[0].targetAngle, 90);
		// 2 RadiusConstraints: one for the centerline arc (60) and one for the slot cap radius (10)
		assert.equal(radConstraints.length, 2);
		assert.ok(radConstraints.some(c => Math.abs(c.targetRadius - 60) < 1e-3));
		assert.ok(radConstraints.some(c => Math.abs(c.targetRadius - 10) < 1e-3));
	});

	it('SlotTool preserves mathematical expressions in DistanceConstraint and RadiusConstraint', () => {
		const sketch = new SketchDocument();
		sketch.addParameter('slot_len', '120');
		sketch.addParameter('slot_rad', '15');
		const { ctx } = createMockContext(sketch);
		const slotTool = new SlotTool('center_to_center');
		slotTool.activate(ctx);

		slotTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(slotTool.step, 1);

		// Lock distance with expression
		slotTool.lockDistance('slot_len / 2');

		slotTool.onMouseDown(makeMouseEvent(100, 0));
		assert.equal(slotTool.step, 2);

		// Lock radius with expression
		slotTool.lockRadius('slot_rad + 5');

		const distConstraints = [...sketch.constraints.values()].filter(
			c => c instanceof DistanceConstraint
		) as DistanceConstraint[];
		const radConstraints = [...sketch.constraints.values()].filter(
			c => c instanceof RadiusConstraint
		) as RadiusConstraint[];

		assert.equal(distConstraints.length, 1);
		assert.equal(distConstraints[0].targetDistance, 60);
		assert.equal(distConstraints[0].expression, 'slot_len / 2');

		assert.equal(radConstraints.length, 1);
		assert.equal(radConstraints[0].targetRadius, 20);
		assert.equal(radConstraints[0].expression, 'slot_rad + 5');

		// Changing parameter recalculates constraints!
		sketch.updateParameter('slot_len', 'slot_len', '200');
		assert.equal(distConstraints[0].targetDistance, 100);

		sketch.updateParameter('slot_rad', 'slot_rad', '30');
		assert.equal(radConstraints[0].targetRadius, 35);
	});

	it('CanvasInteraction handleKeyDown switches Slot modes with Alt+1..5', () => {
		const switchedModes: string[] = [];
		let prevented = 0;
		const slotTool = new SlotTool();
		(slotTool.sidebarPanel as any).options.onSelectMode = (mode: string) => {
			switchedModes.push(mode);
		};
		const fakeInteraction = {
			isMac: false,
			activeTool: 'slot',
			activeToolInstance: slotTool,
		};

		const makeAltKey = (code: string, key: string) =>
			({
				altKey: true,
				ctrlKey: false,
				metaKey: false,
				code,
				key,
				preventDefault: () => {
					prevented++;
				},
			}) as any;

		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit1', '1'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit2', '2'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit3', '3'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit4', '4'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit5', '5'));

		assert.deepEqual(switchedModes, [
			'center_to_center',
			'center_point',
			'overall',
			'three_point_arc',
			'center_point_arc',
		]);
		assert.equal(prevented, 5);
	});

	it('CanvasInteraction handleKeyDown switches Spline modes with Alt+1..2', () => {
		const switchedModes: string[] = [];
		let prevented = 0;
		const splineTool = new SplineTool();
		(splineTool.sidebarPanel as any).options.onSelectMode = (mode: string) => {
			switchedModes.push(mode);
		};
		const fakeInteraction = {
			isMac: false,
			activeTool: 'spline',
			activeToolInstance: splineTool,
		};

		const makeAltKey = (code: string, key: string) =>
			({
				altKey: true,
				ctrlKey: false,
				metaKey: false,
				code,
				key,
				preventDefault: () => {
					prevented++;
				},
			}) as any;

		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit1', '1'));
		CanvasInteraction.prototype.handleKeyDown.call(fakeInteraction as any, makeAltKey('Digit2', '2'));

		assert.deepEqual(switchedModes, ['fit', 'control']);
		assert.equal(prevented, 2);
	});
});

describe('Inspector Primitive & Constraint Editing Methods', () => {
	it('setPointCoords updates free point and fixed point coordinates', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 10, y: 20 });
		assert.ok(sketch.setPointCoords(p1.id, 35, -15));
		assert.ok(Math.abs(p1.x - 35) < 1e-4);
		assert.ok(Math.abs(p1.y - -15) < 1e-4);

		// Fixed point
		const fixC = sketch.addFixedConstraint(p1.id);
		assert.ok(fixC);
		assert.ok(sketch.setPointCoords(p1.id, 100, 200));
		assert.ok(Math.abs(p1.x - 100) < 1e-4);
		assert.ok(Math.abs(p1.y - 200) < 1e-4);
		assert.equal(fixC!.targetX, 100);
		assert.equal(fixC!.targetY, 200);
	});

	it('setLineLength and setLineAngle update line geometry and existing distance constraint', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 50, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		// Without distance constraint
		assert.ok(sketch.setLineLength(line.id, 80));
		assert.ok(Math.abs(Math.hypot(p2.x - p1.x, p2.y - p1.y) - 80) < 1e-3);

		// With distance constraint
		const distC = sketch.addDistanceConstraint(p1.id, p2.id, 80);
		assert.ok(distC);
		assert.ok(sketch.setLineLength(line.id, 120));
		assert.equal(distC!.targetDistance, 120);
		assert.ok(Math.abs(Math.hypot(p2.x - p1.x, p2.y - p1.y) - 120) < 1e-3);

		// Angle update to 90 degrees
		assert.ok(sketch.setLineAngle(line.id, 90));
		const angleDeg = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
		assert.ok(Math.abs(angleDeg - 90) < 1e-2);
		assert.ok(Math.abs(Math.hypot(p2.x - p1.x, p2.y - p1.y) - 120) < 1e-2);
	});

	it('setCircleOrArcRadius and setArcAngle update circle, arc, and attached constraints', () => {
		const sketch = new SketchDocument();
		const cPt = sketch.addPoint({ x: 0, y: 0 });
		const circle = sketch.addCircle(cPt.id, 25);

		assert.ok(sketch.setCircleOrArcRadius(circle.id, 40));
		assert.ok(Math.abs(circle.radius - 40) < 1e-4);

		const radC = sketch.addRadiusConstraint(circle.id, 40);
		assert.ok(radC);
		assert.ok(sketch.setCircleOrArcRadius(circle.id, 65));
		assert.equal(radC!.targetRadius, 65);
		assert.ok(Math.abs(circle.radius - 65) < 1e-4);

		// Arc radius and angle
		const ac = sketch.addPoint({ x: 0, y: 0 });
		const as = sketch.addPoint({ x: 30, y: 0 });
		const ae = sketch.addPoint({ x: 0, y: 30 });
		const arc = sketch.addArc(ac.id, as.id, ae.id, 30, false);

		assert.ok(sketch.setCircleOrArcRadius(arc.id, 50));
		assert.ok(Math.abs(arc.radius - 50) < 1e-3);
		assert.ok(Math.abs(Math.hypot(as.x - ac.x, as.y - ac.y) - 50) < 1e-3);
		assert.ok(Math.abs(Math.hypot(ae.x - ac.x, ae.y - ac.y) - 50) < 1e-3);

		assert.ok(sketch.setArcAngle(arc.id, 180));
		const sweepRad = Math.atan2(ae.y - ac.y, ae.x - ac.x) - Math.atan2(as.y - ac.y, as.x - ac.x);
		const sweepDeg = ((sweepRad < 0 ? sweepRad + 2 * Math.PI : sweepRad) * 180) / Math.PI;
		assert.ok(Math.abs(sweepDeg - 180) < 1e-2);
	});

	it('setEllipseParams and updateDimensionalConstraint update ellipse and dimensional constraints', () => {
		const sketch = new SketchDocument();
		const ec = sketch.addPoint({ x: 0, y: 0 });
		const emaj = sketch.addPoint({ x: 40, y: 0 });
		const emin = sketch.addPoint({ x: 0, y: 20 });
		const ellipse = sketch.addEllipse(ec.id, emaj.id, emin.id);

		assert.ok(sketch.setEllipseParams(ellipse.id, { rx: 60, ry: 30, rotationDeg: 45 }));
		assert.ok(Math.abs(Math.hypot(emaj.x - ec.x, emaj.y - ec.y) - 60) < 1e-2);
		assert.ok(Math.abs(Math.hypot(emin.x - ec.x, emin.y - ec.y) - 30) < 1e-2);
		const rotDeg = (Math.atan2(emaj.y - ec.y, emaj.x - ec.x) * 180) / Math.PI;
		assert.ok(Math.abs(rotDeg - 45) < 1e-2);

		// Dimensional constraints update
		const p1 = sketch.addPoint({ x: 0, y: 100 });
		const p2 = sketch.addPoint({ x: 50, y: 100 });
		const dc = sketch.addDistanceConstraint(p1.id, p2.id, 50);
		assert.ok(dc);
		assert.ok(sketch.updateDimensionalConstraint(dc!.id, 95));
		assert.equal(dc!.targetDistance, 95);
		assert.ok(Math.abs(Math.hypot(p2.x - p1.x, p2.y - p1.y) - 95) < 1e-2);
	});

	it('setLineLength and setCircleOrArcRadius achieve exact target values on EqualLength / EqualRadius constrained geometry', () => {
		const sketch = new SketchDocument();
		const pA = sketch.addPoint({ x: -50, y: 0 });
		const pB = sketch.addPoint({ x: 50, y: 0 });
		const pC = sketch.addPoint({ x: 0, y: 80 });
		sketch.addFixedConstraint(pA.id);
		sketch.addLine(pA.id, pB.id);
		const lLeft = sketch.addLine(pA.id, pC.id);
		const lRight = sketch.addLine(pB.id, pC.id);
		sketch.addHorizontalConstraint(pA.id, pB.id);
		sketch.addDistanceConstraint(pA.id, pB.id, 100);
		sketch.addEqualLengthConstraint(lLeft.id, lRight.id);
		sketch.solve();

		assert.ok(sketch.setLineLength(lLeft.id, 120));
		const lenLeft = Math.hypot(pC.x - pA.x, pC.y - pA.y);
		const lenRight = Math.hypot(pC.x - pB.x, pC.y - pB.y);
		assert.ok(Math.abs(lenLeft - 120) < 1e-3, `Expected 120, got ${lenLeft}`);
		assert.ok(Math.abs(lenRight - 120) < 1e-3, `Expected 120, got ${lenRight}`);

		// Changing line angle on 1-DoF EqualLength triangle adjusts side lengths to achieve exact angle
		assert.ok(sketch.setLineAngle(lLeft.id, 45));
		const angleLeft = (Math.atan2(pC.y - pA.y, pC.x - pA.x) * 180) / Math.PI;
		assert.ok(Math.abs(angleLeft - 45) < 1e-3, `Expected 45°, got ${angleLeft}`);
		assert.ok(Math.abs(Math.hypot(pC.x - pA.x, pC.y - pA.y) - Math.hypot(pC.x - pB.x, pC.y - pB.y)) < 1e-3);

		// Changing relative angle between two lines on 1-DoF EqualLength triangle (60° -> equilateral triangle of side 100)
		assert.ok(sketch.setLinesRelativeAngle(lLeft.id, lRight.id, 60));
		assert.ok(Math.abs(Math.hypot(pC.x - pA.x, pC.y - pA.y) - 100) < 1e-2);
		assert.ok(Math.abs(Math.hypot(pC.x - pB.x, pC.y - pB.y) - 100) < 1e-2);

		// EqualRadius circles
		const c1Pt = sketch.addPoint({ x: -100, y: 0 });
		const c2Pt = sketch.addPoint({ x: 100, y: 0 });
		const c1 = sketch.addCircle(c1Pt.id, 25);
		const c2 = sketch.addCircle(c2Pt.id, 25);
		sketch.addEqualRadiusConstraint(c1.id, c2.id);
		sketch.solve();

		assert.ok(sketch.setCircleOrArcRadius(c1.id, 60));
		assert.ok(Math.abs(c1.radius - 60) < 1e-3);
		assert.ok(Math.abs(c2.radius - 60) < 1e-3);
	});

	it('getEntitiesForConstraint and getConstraintsForEntity return accurate linked primitives', () => {
		const sketch = new SketchDocument();

		// Points & Lines
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const p3 = sketch.addPoint({ x: 0, y: 100 });
		const p4 = sketch.addPoint({ x: 100, y: 100 });
		const l1 = sketch.addLine(p1.id, p2.id);
		const l2 = sketch.addLine(p3.id, p4.id);

		// EqualLength constraint between l1 and l2
		const eqLen = sketch.addEqualLengthConstraint(l1.id, l2.id)!;
		assert.ok(eqLen);
		const eqEntities = sketch.getEntitiesForConstraint(eqLen);
		assert.deepEqual(
			eqEntities.map(e => ({ id: e.id, type: e.type })),
			[
				{ id: l1.id, type: 'line' },
				{ id: l2.id, type: 'line' },
			]
		);

		// PointToLineDistanceConstraint
		const freePt = sketch.addPoint({ x: 50, y: 50 });
		const p2lDist = sketch.addPointToLineDistanceConstraint(freePt.id, l1.id, 50)!;
		assert.ok(p2lDist);
		const p2lEntities = sketch.getEntitiesForConstraint(p2lDist);
		assert.deepEqual(
			p2lEntities.map(e => ({ id: e.id, type: e.type })),
			[
				{ id: freePt.id, type: 'point' },
				{ id: l1.id, type: 'line' },
			]
		);
		// Verified line and point both find point_to_line_distance
		const l1Constraints = sketch.getConstraintsForEntity('line', l1.id);
		assert.ok(l1Constraints.some(c => c.id === p2lDist.id));
		const ptConstraints = sketch.getConstraintsForEntity('point', freePt.id);
		assert.ok(ptConstraints.some(c => c.id === p2lDist.id));

		// Concentric circles
		const cCenter1 = sketch.addPoint({ x: 200, y: 200 });
		const cCenter2 = sketch.addPoint({ x: 200, y: 200 });
		const c1 = sketch.addCircle(cCenter1.id, 30);
		const c2 = sketch.addCircle(cCenter2.id, 60);
		const conc = sketch.addConcentricConstraint(c1.id, c2.id)!;
		assert.ok(conc);
		const concEntities = sketch.getEntitiesForConstraint(conc);
		assert.deepEqual(
			concEntities.map(e => ({ id: e.id, type: e.type })),
			[
				{ id: c1.id, type: 'circle' },
				{ id: c2.id, type: 'circle' },
			]
		);

		// Arc Angle Constraint
		const arcCenter = sketch.addPoint({ x: 300, y: 300 });
		const arcStart = sketch.addPoint({ x: 350, y: 300 });
		const arcEnd = sketch.addPoint({ x: 300, y: 350 });
		const arc = sketch.addArc(arcCenter.id, arcStart.id, arcEnd.id, 50);
		const arcAngle = sketch.addArcAngleConstraint(arc.id, 90)!;
		assert.ok(arcAngle);
		const arcAngleEntities = sketch.getEntitiesForConstraint(arcAngle);
		assert.deepEqual(
			arcAngleEntities.map(e => ({ id: e.id, type: e.type })),
			[{ id: arc.id, type: 'arc' }]
		);

		// Verified dependent primitive filtering when one primitive is selected
		const eqLinkedToL1 = sketch.getEntitiesForConstraint(eqLen).filter(e => e.id !== l1.id);
		assert.deepEqual(eqLinkedToL1, [{ id: l2.id, type: 'line' }]);
		const eqLinkedToL2 = sketch.getEntitiesForConstraint(eqLen).filter(e => e.id !== l2.id);
		assert.deepEqual(eqLinkedToL2, [{ id: l1.id, type: 'line' }]);

		// Selection switching to linked primitive
		sketch.selectEntity(l1.id, 'line', false);
		assert.ok(sketch.selection.lineIds.has(l1.id));
		assert.ok(!sketch.selection.lineIds.has(l2.id));

		sketch.selectEntity(eqLinkedToL1[0].id, eqLinkedToL1[0].type, false);
		assert.ok(!sketch.selection.lineIds.has(l1.id));
		assert.ok(sketch.selection.lineIds.has(l2.id));
	});

	it('CircleTool snaps only when choosing center, disables snapping when choosing radius', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const circleTool = new CircleTool();
		circleTool.activate(ctx);

		assert.equal(circleTool.step, 0);
		assert.equal(circleTool.shouldSnap(), true);

		// Click 1: center at (10, 10)
		circleTool.onMouseDown(makeMouseEvent(10, 10));
		assert.equal(circleTool.step, 1);
		assert.equal(circleTool.shouldSnap(), false);

		// Click 2: radius at (40, 10), even if an artificial snap is in the event, it is ignored
		const snappedEvt = makeMouseEvent(40, 10);
		snappedEvt.snap = { type: 'point', worldPos: new Vec2(999, 999), screenPos: { x: 999, y: 999 } };
		snappedEvt.effectiveWorld = { x: 999, y: 999 };
		circleTool.onMouseDown(snappedEvt);

		assert.equal(circleTool.step, 0);
		assert.equal(sketch.circles.size, 1);
		const c = Array.from(sketch.circles.values())[0];
		assert.equal(c.radius, 30); // 40 - 10 = 30, not 999
	});

	it('EllipseTool snaps only when choosing center, disables snapping for major and minor axes', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const ellipseTool = new EllipseTool();
		ellipseTool.activate(ctx);

		assert.equal(ellipseTool.step, 0);
		assert.equal(ellipseTool.shouldSnap(), true);

		// Step 0 -> center at (0, 0)
		ellipseTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(ellipseTool.step, 1);
		assert.equal(ellipseTool.shouldSnap(), false);

		// Step 1 -> major axis at (50, 0), ignores snap
		const snappedEvt1 = makeMouseEvent(50, 0);
		snappedEvt1.snap = { type: 'point', worldPos: new Vec2(888, 888), screenPos: { x: 888, y: 888 } };
		snappedEvt1.effectiveWorld = { x: 888, y: 888 };
		ellipseTool.onMouseDown(snappedEvt1);
		assert.equal(ellipseTool.step, 2);
		assert.equal(ellipseTool.shouldSnap(), false);

		// Step 2 -> minor axis at (0, 20), ignores snap
		const snappedEvt2 = makeMouseEvent(0, 20);
		snappedEvt2.snap = { type: 'point', worldPos: new Vec2(777, 777), screenPos: { x: 777, y: 777 } };
		snappedEvt2.effectiveWorld = { x: 777, y: 777 };
		ellipseTool.onMouseDown(snappedEvt2);
		assert.equal(ellipseTool.step, 0);
		assert.equal(sketch.ellipses.size, 1);

		const el = Array.from(sketch.ellipses.values())[0];
		const majPt = sketch.points.get(el.majorAxisPointId)!;
		const minPt = sketch.points.get(el.minorAxisPointId)!;
		assert.equal(majPt.x, 50);
		assert.equal(majPt.y, 0);
		assert.equal(minPt.x, 0);
		assert.equal(minPt.y, 20);
	});

	it('EllipseTool minor axis preview and creation follows the side user drags towards (positive and negative)', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const ellipseTool = new EllipseTool();
		ellipseTool.activate(ctx);

		// Center (100, 100), Major axis (200, 100) -> ux=(1, 0), vx=(0, 1)
		ellipseTool.onMouseDown(makeMouseEvent(100, 100));
		ellipseTool.onMouseDown(makeMouseEvent(200, 100));
		assert.equal(ellipseTool.step, 2);

		const createdLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
		const origDoc = (globalThis as any).document;
		(globalThis as any).document = {
			...origDoc,
			createElementNS: (_ns: string, tag: string) => {
				const attrs: Record<string, any> = {};
				return {
					tag,
					setAttribute: (k: string, v: any) => {
						attrs[k] = v;
						if (tag === 'line' && k === 'y2') {
							createdLines.push({
								x1: parseFloat(attrs['x1']),
								y1: parseFloat(attrs['y1']),
								x2: parseFloat(attrs['x2']),
								y2: parseFloat(attrs['y2']),
							});
						}
					},
					style: {},
					appendChild: () => {},
					textContent: '',
				};
			},
		};

		try {
			// Drag towards negative Y (100, 60) -> dy = -40, so sign = -1
			const mockRenderCtx = {
				viewport: ctx.viewport,
				sketch,
				targetGroup: {
					appendChild: () => {},
				} as any,
				cursorScreen: new Vec2(100, 60),
				cursorWorld: new Vec2(100, 60),
				snap: null,
				isConstruction: false,
			};
			ellipseTool.renderPreview(mockRenderCtx);

			// In screen coordinates with default mock viewport (zoom=1, pan=0, sy=-wy or identity):
			// The minor axis line should end at y=60, not y=140!
			const axisLine = createdLines.find(l => Math.abs(l.x2 - 100) < 1 && Math.abs(l.y2 - 60) < 1);
			assert.ok(axisLine, 'Minor axis preview ray should end on the dragged side (y=60)');
		} finally {
			(globalThis as any).document = origDoc;
		}

		// Click to create with minor axis on negative side
		ellipseTool.onMouseDown(makeMouseEvent(100, 60));
		assert.equal(sketch.ellipses.size, 1);
		const el = Array.from(sketch.ellipses.values())[0];
		const minPt = sketch.points.get(el.minorAxisPointId)!;
		assert.equal(minPt.x, 100);
		assert.equal(minPt.y, 60); // 100 - 40 = 60, not opposite (140)
	});

	it('ArcTool in center mode snaps center to all targets, and snaps boundary points (start/end) without grid', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);

		const targetPt = sketch.addPoint({ x: 40, y: 0 });
		const targetPt2 = sketch.addPoint({ x: 0, y: 40 });

		const arcTool = new ArcTool('center');
		arcTool.activate(ctx);

		assert.equal(arcTool.step, 0);
		assert.equal(arcTool.shouldSnap(), true);

		// Step 0: Center at (0, 0)
		arcTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(arcTool.step, 1);
		assert.equal(arcTool.shouldSnap(), 'no-grid');

		// Step 1: Start point / radius snapped to targetPt (40, 0)
		const snappedEvt1 = makeMouseEvent(40, 0);
		snappedEvt1.snap = { type: 'point', id: targetPt.id, worldPos: new Vec2(40, 0), screenPos: { x: 40, y: 0 } };
		arcTool.onMouseDown(snappedEvt1);
		assert.equal(arcTool.step, 2);
		assert.equal(arcTool.shouldSnap(), 'no-grid');

		// Step 2: End point / sweep angle snapped to targetPt2 (0, 40)
		const snappedEvt2 = makeMouseEvent(0, 40);
		snappedEvt2.snap = { type: 'point', id: targetPt2.id, worldPos: new Vec2(0, 40), screenPos: { x: 0, y: 40 } };
		arcTool.onMouseDown(snappedEvt2);
		assert.equal(arcTool.step, 0);
		assert.equal(sketch.arcs.size, 1);
		const arc = Array.from(sketch.arcs.values())[0];
		assert.equal(arc.startPointId, targetPt.id);
		assert.equal(arc.endPointId, targetPt2.id);
		assert.equal(arc.radius, 40);
	});

	it('ArcTool in 3-point mode snaps boundary points with no-grid, disables snapping on curvature/radius point', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);

		const pTarget1 = sketch.addPoint({ x: 0, y: 0 });
		const pTarget2 = sketch.addPoint({ x: 40, y: 0 });

		const arcTool = new ArcTool('three_point');
		arcTool.activate(ctx);

		assert.equal(arcTool.step, 0);
		assert.equal(arcTool.shouldSnap(), 'no-grid');

		// Step 0: First boundary point snapped to pTarget1
		const snapEvt0 = makeMouseEvent(0, 0);
		snapEvt0.snap = { type: 'point', id: pTarget1.id, worldPos: new Vec2(0, 0), screenPos: { x: 0, y: 0 } };
		arcTool.onMouseDown(snapEvt0);
		assert.equal(arcTool.step, 1);
		assert.equal(arcTool.shouldSnap(), 'no-grid');

		// Step 1: Second boundary point snapped to pTarget2
		const snapEvt1 = makeMouseEvent(40, 0);
		snapEvt1.snap = { type: 'point', id: pTarget2.id, worldPos: new Vec2(40, 0), screenPos: { x: 40, y: 0 } };
		arcTool.onMouseDown(snapEvt1);
		assert.equal(arcTool.step, 2);
		assert.equal(arcTool.shouldSnap(), false);

		// Step 2: Third point at (20, 20), ignores snap
		const snappedEvt = makeMouseEvent(20, 20);
		snappedEvt.snap = { type: 'point', worldPos: new Vec2(777, 777), screenPos: { x: 777, y: 777 } };
		arcTool.onMouseDown(snappedEvt);
		assert.equal(arcTool.step, 0);
		assert.equal(sketch.arcs.size, 1);
		const arc = Array.from(sketch.arcs.values())[0];
		assert.equal(arc.startPointId, pTarget1.id);
		assert.equal(arc.endPointId, pTarget2.id);
	});

	it('ArcTool in tangent mode snaps on attachment point and boundary end point without grid', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);

		// Create an existing line from (0, 0) to (50, 0) and target point at (80, 30)
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 50, y: 0 });
		sketch.addLine(p1.id, p2.id);
		const targetEndPt = sketch.addPoint({ x: 80, y: 30 });

		const arcTool = new ArcTool('tangent');
		arcTool.activate(ctx);

		assert.equal(arcTool.step, 0);
		assert.equal(arcTool.shouldSnap(), true);

		// Step 0: Click endpoint p2 (50, 0)
		const snapEvt0 = makeMouseEvent(50, 0);
		snapEvt0.snap = { type: 'point', id: p2.id, worldPos: new Vec2(50, 0), screenPos: { x: 50, y: 0 } };
		arcTool.onMouseDown(snapEvt0);
		assert.equal(arcTool.step, 1);
		assert.equal(arcTool.shouldSnap(), 'no-grid');

		// Step 1: End point at targetEndPt (80, 30), snaps to target point
		const snappedEvt1 = makeMouseEvent(80, 30);
		snappedEvt1.snap = { type: 'point', id: targetEndPt.id, worldPos: new Vec2(80, 30), screenPos: { x: 80, y: 30 } };
		arcTool.onMouseDown(snappedEvt1);
		assert.equal(arcTool.step, 0);
		assert.equal(sketch.arcs.size, 1);
		const arc = Array.from(sketch.arcs.values())[0];
		assert.equal(arc.startPointId, p2.id);
		assert.equal(arc.endPointId, targetEndPt.id);
	});

	it('EllipseTool in elliptical_arc mode snaps only when choosing center, disables snapping on major/minor/angles', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const elArcTool = new EllipseTool('elliptical_arc');
		elArcTool.activate(ctx);

		assert.equal(elArcTool.step, 0);
		assert.equal(elArcTool.shouldSnap(), true);

		// Step 0: Center at (0, 0)
		elArcTool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(elArcTool.step, 1);
		assert.equal(elArcTool.shouldSnap(), false);

		// Step 1: Major axis at (60, 0)
		const evt1 = makeMouseEvent(60, 0);
		evt1.snap = { type: 'point', worldPos: new Vec2(999, 999), screenPos: { x: 999, y: 999 } };
		elArcTool.onMouseDown(evt1);
		assert.equal(elArcTool.step, 2);
		assert.equal(elArcTool.shouldSnap(), false);

		// Step 2: Minor axis at (0, 30)
		const evt2 = makeMouseEvent(0, 30);
		evt2.snap = { type: 'point', worldPos: new Vec2(888, 888), screenPos: { x: 888, y: 888 } };
		elArcTool.onMouseDown(evt2);
		assert.equal(elArcTool.step, 3);
		assert.equal(elArcTool.shouldSnap(), false);

		// Step 3: Start point angle at (60, 0)
		const evt3 = makeMouseEvent(60, 0);
		evt3.snap = { type: 'point', worldPos: new Vec2(777, 777), screenPos: { x: 777, y: 777 } };
		elArcTool.onMouseDown(evt3);
		assert.equal(elArcTool.step, 4);
		assert.equal(elArcTool.shouldSnap(), false);

		// Step 4: End point angle at (0, 30)
		const evt4 = makeMouseEvent(0, 30);
		evt4.snap = { type: 'point', worldPos: new Vec2(666, 666), screenPos: { x: 666, y: 666 } };
		elArcTool.onMouseDown(evt4);
		assert.equal(elArcTool.step, 0);
		assert.equal(sketch.ellipticalArcs.size, 1);
	});
});

describe('Polygon tool modes', () => {
	it('focuses and selects the first measurement and preserves selection as the mouse updates it', () => {
		for (const mode of ['circumscribed', 'inscribed', 'edge'] as const) {
			const { ctx } = createMockContext(new SketchDocument());
			const tool = new PolygonTool();
			tool.setMode(mode);
			tool.activate(ctx);

			const field = mode === 'edge' ? 'size' : 'radius';
			const input = tool.popup.getInputElement(field)!;
			const mockDocument = { activeElement: null as HTMLInputElement | null };
			Object.assign(input, {
				tagName: 'INPUT',
				closest: () => tool.popup.container,
				focus: () => {
					mockDocument.activeElement = input;
				},
				select: () => {
					Object.assign(input, { selectionStart: 0, selectionEnd: input.value.length });
				},
			});
			tool.popup.container = { classList: { remove() {} } } as unknown as HTMLElement;
			tool.popup.setError = () => {};
			const originalDocument = globalThis.document;
			globalThis.document = mockDocument as unknown as Document;
			try {
				let defaultPrevented = false;
				const event = makeMouseEvent(0, 0);
				event.raw.preventDefault = () => {
					defaultPrevented = true;
				};
				Object.assign(event.raw, { button: 0, clientX: 0, clientY: 0 });
				CanvasInteraction.prototype['handleMouseDown'].call(
					{
						activeTool: 'polygon',
						activeToolInstance: tool,
						svg: { ownerDocument: mockDocument },
						highlightManager: { clear() {} },
						lastClickPos: event.screen,
						cancelAnimation() {},
						isSnapModifier: () => false,
						getScreenPos: () => event.screen,
						createToolMouseEvent: () => event,
						updateToolPreview() {},
					},
					event.raw
				);
				assert.equal(defaultPrevented, true);
				assert.equal(mockDocument.activeElement, input);
				assert.equal(input.selectionStart, 0);
				assert.equal(input.selectionEnd, 1);

				tool.onMouseMove(makeMouseEvent(12, 0));
				assert.equal(input.value, '12');
				assert.equal(input.selectionStart, 0);
				assert.equal(input.selectionEnd, 2);
			} finally {
				globalThis.document = originalDocument;
			}
		}
	});

	it('uses the second click as a side midpoint by default and as a vertex in inscribed mode', () => {
		for (const mode of ['circumscribed', 'inscribed'] as const) {
			const sketch = new SketchDocument();
			const { ctx } = createMockContext(sketch);
			const tool = new PolygonTool();
			assert.equal(tool.mode, 'circumscribed');
			tool.setMode(mode);
			tool.activate(ctx);
			tool.onMouseDown(makeMouseEvent(0, 0));
			tool.onMouseDown(makeMouseEvent(12, 9));

			assert.equal(sketch.lines.size, 6);
			const [edge] = sketch.lines.values();
			const start = sketch.points.get(edge.p1Id)!;
			const end = sketch.points.get(edge.p2Id)!;
			const handle = mode === 'inscribed' ? start : new Vec2().midpoint(start, end);
			assert.ok(Vec2.from(handle).distanceTo(new Vec2(12, 9)) < 1e-6);
		}
	});

	it('dimensions the inscribed radius from the center to a vertex', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const tool = new PolygonTool();
		tool.setMode('inscribed');
		tool.activate(ctx);
		tool.onMouseDown(makeMouseEvent(0, 0));
		tool.popup.setValue('radius', '20 / 2');
		tool.popup.onChange?.('radius', 10);
		tool.onMouseDown(makeMouseEvent(25, 0));

		const radius = [...sketch.constraints.values()].find(c => c instanceof DistanceConstraint);
		assert.equal(radius?.targetDistance, 10);
		assert.equal(radius?.expression, '20 / 2');
		assert.ok(sketch.selection.constraintIds.has(radius!.id));
	});

	it('uses the two snapped endpoints for one edge and places the remaining vertices on the chosen side', () => {
		for (const side of [-1, 1]) {
			const sketch = new SketchDocument();
			const { ctx, isConstruction } = createMockContext(sketch);
			isConstruction.value = true;
			const tool = new PolygonTool();
			tool.setMode('edge');
			tool.activate(ctx);
			const a = sketch.addPoint(new Vec2(3, 2), true);
			const b = sketch.addPoint(new Vec2(13, 2), true);
			const base = sketch.addLine(a.id, b.id, 'construction');
			for (const point of [a, b]) {
				tool.onMouseDown(
					makeMouseEvent(point.x, point.y, {
						type: 'point',
						id: point.id,
						worldPos: point,
						screenPos: point,
					})
				);
			}
			assert.equal(tool.popup.isRadiusVisible(), false);
			assert.equal(tool.shouldSnap(), false);
			tool.onMouseDown(makeMouseEvent(8, 2));
			assert.equal(sketch.lines.size, 1);
			tool.onMouseDown(makeMouseEvent(8, 2 + side * 10));

			assert.equal(sketch.lines.size, 6);
			assert.ok(sketch.lines.has(base.id));
			for (const line of sketch.lines.values()) {
				assert.equal(line.isConstruction, true);
				const p1 = sketch.points.get(line.p1Id)!;
				const p2 = sketch.points.get(line.p2Id)!;
				assert.ok(Math.abs(Vec2.from(p1).distanceTo(p2) - 10) < 1e-6);
				assert.ok((p1.y - 2) * side >= -1e-6);
				assert.ok((p2.y - 2) * side >= -1e-6);
			}
			assert.equal(sketch.undo(), true);
			assert.equal(sketch.lines.size, 1);
			assert.equal(sketch.points.size, 2);
		}
	});

	it('starts center radii at zero and finishes the current preview in Select on Enter', () => {
		for (const mode of ['circumscribed', 'inscribed'] as const) {
			const sketch = new SketchDocument();
			const { ctx } = createMockContext(sketch);
			const tool = new PolygonTool();
			const switches: string[] = [];
			ctx.setTool = id => switches.push(id);
			tool.setMode(mode);
			tool.activate(ctx);
			tool.onMouseDown(makeMouseEvent(0, 0));
			const enter = { key: 'Enter', code: 'Enter', preventDefault() {} } as KeyboardEvent;

			assert.equal(tool.popup.getNumericValue('radius'), 0);
			tool.onKeyDown(enter);
			assert.equal(sketch.lines.size, 0);
			assert.deepEqual(switches, []);

			tool.onMouseMove(makeMouseEvent(0.5, 0));
			assert.equal(tool.popup.getNumericValue('radius'), 0.5);
			CanvasInteraction.prototype.handleKeyDown.call({ activeTool: 'polygon', activeToolInstance: tool }, enter);

			assert.equal(sketch.lines.size, 6);
			assert.deepEqual(switches, ['select']);
			const [edge] = sketch.lines.values();
			const start = sketch.points.get(edge.p1Id)!;
			const end = sketch.points.get(edge.p2Id)!;
			const handle = mode === 'inscribed' ? start : new Vec2().midpoint(start, end);
			assert.ok(Vec2.from(handle).distanceTo(new Vec2(0.5, 0)) < 1e-6);
		}
	});

	it('uses the entered Edge size and the hovered side when Enter confirms from the popup', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const tool = new PolygonTool();
		const switches: string[] = [];
		ctx.setTool = id => switches.push(id);
		tool.setMode('edge');
		tool.activate(ctx);
		tool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(tool.popup.isFieldVisible('size'), true);
		assert.equal(tool.popup.getNumericValue('size'), 0);

		tool.onMouseMove(makeMouseEvent(14, 0));
		assert.equal(tool.popup.getNumericValue('size'), 14);
		tool.onMouseDown(makeMouseEvent(20, 0));
		assert.equal(tool.popup.getNumericValue('size'), 20);
		tool.popup.setValue('size', '18 / 2');
		tool.popup.onChange?.('size', 9);
		tool.onMouseMove(makeMouseEvent(2, -5));
		assert.equal(tool.popup.getNumericValue('size'), 9);
		tool.popup.onCommit?.();

		assert.deepEqual(switches, ['select']);
		assert.equal(sketch.lines.size, 6);
		for (const line of sketch.lines.values()) {
			const start = sketch.points.get(line.p1Id)!;
			const end = sketch.points.get(line.p2Id)!;
			assert.ok(Math.abs(Vec2.from(start).distanceTo(end) - 9) < 1e-6);
			assert.ok(start.y <= 1e-6 && end.y <= 1e-6);
		}
		const length = [...sketch.constraints.values()].find(c => c instanceof DistanceConstraint);
		assert.equal(length?.targetDistance, 9);
		assert.equal(length?.expression, '18 / 2');
		assert.equal(sketch.undo(), true);
		assert.equal(sketch.points.size, 0);
	});

	it('keeps the popup at the cursor through redraws in every Polygon mode', () => {
		for (const mode of ['circumscribed', 'inscribed', 'edge'] as const) {
			const sketch = new SketchDocument();
			const { ctx } = createMockContext(sketch);
			const tool = new PolygonTool();
			const positions: Vec2[] = [];
			const show = tool.popup.show.bind(tool.popup);
			tool.popup.show = position => {
				show(position);
				positions.push(position as Vec2);
			};
			tool.popup.updatePosition = position => positions.push(position as Vec2);
			ctx.requestRender = () =>
				CanvasInteraction.prototype.render.call({
					activeTool: 'polygon',
					viewport: ctx.viewport,
					renderer: { render() {} },
					highlightManager: { refresh() {} },
					tools: new Map([['polygon', tool]]),
					updateToolPreview() {},
				});

			const mouseEvent = (x: number, y: number) => ({
				...makeMouseEvent(x, y),
				client: new Vec2(x + 100, y + 50),
			});
			tool.setMode(mode);
			tool.activate(ctx);
			tool.onMouseDown(mouseEvent(15, 10));
			tool.onMouseMove(mouseEvent(35, 10));
			ctx.requestRender();
			const expected = [new Vec2(115, 60), new Vec2(135, 60)];

			if (mode === 'edge') {
				tool.onMouseDown(mouseEvent(40, 10));
				tool.onMouseMove(mouseEvent(30, 25));
				ctx.requestRender();
				expected.push(new Vec2(140, 60), new Vec2(130, 75));
			}

			assert.deepEqual(positions, expected);
		}
	});

	it('uses Alt+1–3 from the active panel and popup and rolls back pending geometry on switch', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const tool = new PolygonTool();
		const shortcut = (digit: number) => ({ altKey: true, code: `Digit${digit}`, preventDefault() {} }) as KeyboardEvent;
		tool.activate(ctx);
		assert.equal(tool.sidebarPanel.handleKeyDown(shortcut(3)), true);
		assert.equal(tool.mode, 'edge');
		tool.onMouseDown(makeMouseEvent(0, 0));
		tool.onMouseDown(makeMouseEvent(10, 0));
		assert.equal(tool.popup.getNumericValue('size'), 10);
		assert.equal(sketch.points.size, 1);
		assert.equal(tool.popup.onKeyDown?.(shortcut(2)), true);
		assert.equal(tool.mode, 'inscribed');
		assert.equal(sketch.points.size, 0);
		assert.equal(tool.popup.isOpen(), false);
		assert.equal(tool.sidebarPanel.handleKeyDown(shortcut(1)), true);
		assert.equal(tool.mode, 'circumscribed');
	});
});

describe('Arc and Ellipse measurement popups', () => {
	const enter = { key: 'Enter', preventDefault() {}, stopPropagation() {} } as KeyboardEvent;

	it('sets the center arc radius and sweep through the popup', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const tool = new ArcTool();
		tool.activate(ctx);
		tool.onMouseDown(makeMouseEvent(0, 0));
		assert.equal(tool.popup.isOpen(), true);
		assert.equal(tool.popup.isFieldVisible('angle'), false);
		tool.onMouseMove(makeMouseEvent(30, 0));
		assert.equal(tool.popup.getNumericValue('radius'), 30);
		tool.popup.setValue('radius', '24 / 2');
		tool.popup.setLocked('radius', true);
		tool.popup.onKeyDown?.(enter);
		assert.equal(tool.popup.isFieldVisible('angle'), true);
		tool.onMouseMove(makeMouseEvent(0, 20));
		assert.equal(tool.popup.getNumericValue('angle'), 90);
		tool.popup.setValue('angle', 120);
		tool.popup.setLocked('angle', true);
		tool.popup.onKeyDown?.(enter);

		const [arc] = sketch.arcs.values();
		const center = sketch.points.get(arc.centerId)!;
		const end = sketch.points.get(arc.endPointId)!;
		assert.ok(Math.abs(arc.radius - 12) < 1e-6);
		assert.ok(Math.abs(end.x - center.x + 6) < 1e-6);
		assert.ok(Math.abs(end.y - center.y - 6 * Math.sqrt(3)) < 1e-6);
		assert.equal([...sketch.constraints.values()].find(c => c instanceof RadiusConstraint)?.expression, '24 / 2');
		assert.equal([...sketch.constraints.values()].find(c => c instanceof AngleConstraint)?.targetAngle, 120);
		assert.equal(tool.popup.isOpen(), false);
	});

	it('updates the other measurement when locking the sweep of a three-point arc', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const tool = new ArcTool('three_point');
		tool.activate(ctx);
		tool.onMouseDown(makeMouseEvent(-10, 0));
		assert.equal(tool.popup.isOpen(), false);
		tool.onMouseDown(makeMouseEvent(10, 0));
		assert.equal(tool.popup.isFieldVisible('angle'), true);
		tool.onMouseMove(makeMouseEvent(0, 5));
		assert.equal(tool.popup.getNumericValue('radius'), 12.5);
		tool.popup.setLocked('radius', true);
		tool.popup.setValue('angle', 180);
		tool.popup.setLocked('angle', true, true);
		assert.equal(tool.popup.isLocked('radius'), false);
		assert.equal(tool.popup.getNumericValue('radius'), 10);
		tool.popup.onKeyDown?.(enter);
		const [arc] = sketch.arcs.values();
		assert.ok(Math.abs(arc.radius - 10) < 1e-6);
	});

	it('creates a tangent arc with the entered radius and sweep', () => {
		const sketch = new SketchDocument();
		const { ctx } = createMockContext(sketch);
		const a = sketch.addPoint(new Vec2(-20, 0));
		const b = sketch.addPoint(new Vec2(0, 0));
		sketch.addLine(a.id, b.id);
		const tool = new ArcTool('tangent');
		tool.activate(ctx);
		tool.onMouseDown(makeMouseEvent(0, 0, { type: 'point', id: b.id, worldPos: b, screenPos: b }));
		tool.onMouseMove(makeMouseEvent(10, 10));
		assert.equal(tool.popup.getNumericValue('angle'), 90);
		tool.popup.setValue('radius', 15);
		tool.popup.setLocked('radius', true);
		tool.popup.setValue('angle', 270);
		tool.popup.setLocked('angle', true);
		tool.popup.onKeyDown?.(enter);
		const [arc] = sketch.arcs.values();
		const end = sketch.points.get(arc.endPointId)!;
		assert.ok(Math.abs(arc.radius - 15) < 1e-6);
		assert.ok(Vec2.from(end).distanceTo(new Vec2(-15, 15)) < 1e-6);
		assert.equal([...sketch.constraints.values()].find(c => c instanceof AngleConstraint)?.targetAngle, 270);
	});

	it('sets both ellipse radii through the popup in either mode', () => {
		for (const mode of ['ellipse', 'elliptical_arc'] as const) {
			const sketch = new SketchDocument();
			const { ctx } = createMockContext(sketch);
			const tool = new EllipseTool(mode);
			tool.activate(ctx);
			tool.onMouseDown(makeMouseEvent(0, 0));
			tool.onMouseMove(makeMouseEvent(30, 0));
			assert.equal(tool.popup.getNumericValue('major'), 30);
			tool.popup.setValue('major', '40 / 2');
			tool.popup.setLocked('major', true);
			tool.popup.onKeyDown?.(enter);
			tool.onMouseMove(makeMouseEvent(0, 15));
			assert.equal(tool.popup.getNumericValue('minor'), 15);
			tool.popup.setValue('minor', 8);
			tool.popup.setLocked('minor', true);
			tool.popup.onKeyDown?.(enter);

			if (mode === 'elliptical_arc') {
				tool.onMouseDown(makeMouseEvent(20, 0));
				tool.onMouseDown(makeMouseEvent(0, 8));
			}

			const [entity] = (mode === 'ellipse' ? sketch.ellipses : sketch.ellipticalArcs).values();
			const center = sketch.points.get(entity.centerId)!;
			assert.ok(Math.abs(Vec2.from(center).distanceTo(sketch.points.get(entity.majorAxisPointId)!) - 20) < 1e-6);
			assert.ok(Math.abs(Vec2.from(center).distanceTo(sketch.points.get(entity.minorAxisPointId)!) - 8) < 1e-6);
			assert.equal([...sketch.constraints.values()].find(c => c instanceof DistanceConstraint)?.expression, '40 / 2');
			assert.equal(tool.popup.isOpen(), false);
		}
	});
});
