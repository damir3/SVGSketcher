import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applySnapConstraint, findSnapTarget } from '../src/canvas/snapping';
import { CircleTool } from '../src/canvas/tools/primitives/circle';
import { ArcTool } from '../src/canvas/tools/primitives/arc';
import type { ToolContext, ToolMouseEvent } from '../src/canvas/tools/types';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { FIXED_REFERENCE_PREFIX, SketchDocument } from '../src/model/sketch';
import { SketchCircle, SketchPoint } from '../src/model/types';
import { EqualRadiusConstraint } from '../src/solver/constraints';
import { setAutoConstraintEnabled } from '../src/settings/preferences';

// Off by default.
setAutoConstraintEnabled('equal', true);

function scene(tool: CircleTool | ArcTool) {
	const sketch = new SketchDocument();
	const viewport = new Viewport();
	viewport.zoom = 3;
	const pt = (x: number, y: number) => sketch.addPoint({ x, y }, true);
	const flags = { isSnappingEnabled: true, isSnapModifierPressed: false };
	const hover = { type: 'line', id: '' };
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
		svg: { querySelectorAll: () => [] },
		highlightManager: { getHoveredTarget: () => hover },
		setCursor() {},
		requestRender() {},
		showToast() {},
		applySnapConstraintIfNeeded: (id: string, snap: ToolMouseEvent['snap']) => applySnapConstraint(sketch, id, snap),
	} as unknown as ToolContext;
	tool.activate(ctx);
	const event = (x: number, y: number) => {
		const world = new Vec2(x, y);
		const screen = viewport.worldToScreen(world);
		const mode = tool.shouldSnap();
		const snap =
			(mode &&
				findSnapTarget(sketch, viewport, screen, {
					activeTool: tool.id,
					...flags,
					allowGrid: mode !== 'no-grid',
					references: { vertices: [...sketch.points.references.values()], curves: [] },
				})) ||
			null;
		return { world, screen, client: screen, snap, effectiveWorld: snap?.worldPos ?? world } as ToolMouseEvent;
	};
	const click = (x: number, y: number) => tool.onMouseDown(event(x, y));
	const move = (x: number, y: number) => tool.onMouseMove(event(x, y));
	const enter = () => tool.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
	const constraints = () =>
		[...sketch.constraints.values()]
			.map(c => c.type)
			.filter(type => type !== 'arc_endpoints')
			.sort();
	return { sketch, viewport, pt, flags, hover, event, click, move, enter, constraints };
}

for (const kind of ['circle', 'arc']) {
	test(kind + ' accepts concentric and equal radius from separate guides in one undo step', () => {
		const tool = kind === 'circle' ? new CircleTool() : new ArcTool();
		const { sketch, pt, click, move, enter, constraints } = scene(tool);
		const center = pt(40, 30);
		const guide = sketch.addCircle(pt(-50, 30).id, 20);
		const dim = sketch.addRadiusConstraint(guide.id, 20, 'radius')!;
		sketch.addArc(center.id, sketch.addPoint({ x: 48, y: 30 }).id, sketch.addPoint({ x: 40, y: 38 }).id, 8, false);
		const before = sketch.takeSnapshot();
		click(40.5, 30);
		move(60.7, 30);
		assert.equal(tool.popup.getNumericValue('radius'), kind === 'circle' ? 40 : 20);
		assert.deepEqual(constraints(), ['radius']);
		enter();
		if (kind === 'arc') click(40, 50);
		assert.equal(tool.step, 0);
		const curve = kind === 'circle' ? [...sketch.circles.values()].at(-1)! : [...sketch.arcs.values()].at(-1)!;
		assert.deepEqual(constraints(), ['concentric', 'equal_radius', 'radius']);
		assert.notEqual(curve.centerId, center.id);
		assert.equal(curve.radius, 20);
		assert.ok(sketch.undo());
		assert.deepEqual(sketch.takeSnapshot(), before);
		assert.ok(sketch.redo());
		const copy = new SketchDocument();
		assert.ok(copy.importSVG(sketch.exportSVG()).success);
		copy.points.get(center.id)!.x += 5;
		assert.ok(copy.updateDimensionalConstraint(dim.id, 24));
		const restored = copy.circles.get(curve.id) ?? copy.arcs.get(curve.id)!;
		assert.ok(Math.abs(restored.radius - 24) < 1e-5);
		assert.ok(copy.points.get(restored.centerId)!.distanceTo(new Vec2(45, 30)) < 1e-5);
	});

	test(kind + ' respects typed dimensions even when a radius matches', () => {
		const tool = kind === 'circle' ? new CircleTool() : new ArcTool();
		const { sketch, pt, click, move, constraints } = scene(tool);
		sketch.addCircle(pt(-60, 30).id, 20);
		click(40, 30);
		move(60.6, 30);
		tool.popup.setValue('radius', kind === 'circle' ? 41 : 20.5);
		tool.popup.setLocked('radius', true);
		click(60.6, 30);
		if (kind === 'arc') click(40, 50);
		assert.deepEqual(constraints(), ['radius']);
		const curve = kind === 'circle' ? [...sketch.circles.values()].at(-1)! : [...sketch.arcs.values()][0];
		assert.equal(curve.radius, 20.5);
	});

	test(kind + ' clears inferred constraints on cancel and modifier, but not on snap toggle', () => {
		const tool = kind === 'circle' ? new CircleTool() : new ArcTool();
		const { sketch, pt, flags, click, move, constraints } = scene(tool);
		sketch.addCircle(pt(40, 30).id, 8);
		sketch.addCircle(pt(-60, 30).id, 20);
		const before = sketch.takeSnapshot();
		click(40, 30);
		move(60.5, 30);
		if (kind === 'arc') click(60.5, 30);
		tool.cancel();
		assert.deepEqual(sketch.takeSnapshot(), before);
		flags.isSnapModifierPressed = true;
		click(40.5, 30);
		click(61, 30);
		if (kind === 'arc') click(40, 50);
		assert.deepEqual(constraints(), []);
		flags.isSnapModifierPressed = false;
		// The toggle covers only the grid and alignment guides.
		flags.isSnappingEnabled = false;
		click(-60, 30);
		click(-51.8, 30);
		if (kind === 'arc') click(-60, 38);
		assert.deepEqual(constraints(), ['concentric', 'equal_radius']);
	});
}

test('a concentric circle never takes Equal Radius from its own center', () => {
	const { sketch, pt, click, constraints } = scene(new CircleTool());
	sketch.addCircle(pt(40, 30).id, 20);
	click(40, 30);
	click(60.5, 30);
	assert.deepEqual(constraints(), ['concentric']);
	assert.equal([...sketch.circles.values()].at(-1)!.radius, 20.5);
});

test('equal radius prefers visible curves by radius error then distance, including arcs', () => {
	const { sketch, pt, click } = scene(new CircleTool());
	sketch.addCircle(pt(500, 30).id, 20.5);
	sketch.addCircle(pt(10, 30).id, 20);
	sketch.addCircle(pt(-70, 30).id, 20.25);
	const arc = sketch.addArc(pt(-20, 30).id, pt(0.25, 30).id, pt(-20, 50.25).id, 20.25, false);
	click(70, 30);
	click(90.5, 30);
	const equal = [...sketch.constraints.values()].find(c => c instanceof EqualRadiusConstraint);
	assert.ok(equal instanceof EqualRadiusConstraint);
	assert.equal(equal.circle1Id, arc.id);
});

test('radius threshold scales with zoom', () => {
	const { sketch, viewport, pt, click, constraints } = scene(new CircleTool());
	viewport.zoom = 8;
	sketch.addCircle(pt(-25, 15).id, 20);
	click(10, 15);
	click(30.6, 15);
	assert.deepEqual(constraints(), []);
});

test('a vertex at either end of an arc wins over a radius matched to another curve', () => {
	for (const atStart of [true, false]) {
		const { sketch, pt, click, constraints } = scene(new ArcTool());
		sketch.addCircle(pt(-60, 30).id, 20);
		const vertex = atStart ? pt(60.5, 30) : pt(40, 51);
		click(40, 30);
		click(60.5, 30);
		click(40, 51);
		const [arc] = sketch.arcs.values();
		assert.equal(atStart ? arc.startPointId : arc.endPointId, vertex.id);
		assert.ok(Math.abs(arc.radius - (atStart ? 20.5 : 21)) < 1e-6);
		assert.deepEqual([vertex.x, vertex.y], atStart ? [60.5, 30] : [40, 51]);
		assert.deepEqual(constraints(), []);
	}
});

test('an arc keeps a matched radius if its end vertex lies on it', () => {
	const { sketch, pt, click, constraints } = scene(new ArcTool());
	sketch.addCircle(pt(-60, 30).id, 20);
	const vertex = pt(40, 50);
	click(40, 30);
	click(60.5, 30);
	click(40, 50);
	const [arc] = sketch.arcs.values();
	assert.equal(arc.endPointId, vertex.id);
	assert.equal(arc.radius, 20);
	assert.deepEqual(constraints(), ['equal_radius']);
});

test('fixed references can drive both snaps without copying reference geometry', () => {
	const { sketch, click, constraints } = scene(new CircleTool());
	const references = (x: number, r: number) => {
		const c1 = new SketchPoint(FIXED_REFERENCE_PREFIX + 'a', x, 30, true);
		const c2 = new SketchPoint(FIXED_REFERENCE_PREFIX + 'b', -50, 30, true);
		return [
			c1,
			c2,
			new SketchCircle({ id: FIXED_REFERENCE_PREFIX + 'first', centerId: c1.id, radius: 8 }),
			new SketchCircle({ id: FIXED_REFERENCE_PREFIX + 'second', centerId: c2.id, radius: r }),
		];
	};
	sketch.setFixedReferences(references(40, 20));
	click(40, 30);
	click(60.5, 30);
	assert.deepEqual(constraints(), ['concentric', 'equal_radius']);
	assert.equal(sketch.circles.size, 1);
	sketch.setFixedReferences(references(45, 24));
	sketch.solve();
	const [circle] = sketch.circles.values();
	assert.ok(Math.abs(circle.radius - 24) < 1e-5);
	assert.ok(Math.abs(sketch.points.get(circle.centerId)!.x - 45) < 1e-5);
});

test('two-point and three-point circles keep the chosen diameter endpoints or chord', () => {
	for (const mode of ['two_point', 'three_point'] as const) {
		const tool = new CircleTool();
		const { sketch, pt, click, constraints } = scene(tool);
		tool.setMode(mode);
		sketch.addCircle(pt(-60, 30).id, 20);
		click(20, 30);
		if (mode === 'two_point') click(60.8, 30);
		else {
			click(40, 50);
			click(60.6, 30);
		}
		assert.deepEqual(constraints(), ['equal_radius']);
		const circle = [...sketch.circles.values()].at(-1)!;
		assert.equal(circle.radius, 20);
		assert.ok(sketch.points.get(circle.centerId)!.distanceTo(new Vec2(40, 30)) < 1e-6);
	}
});

test('a three-point arc can take the matching radius on either side of a chord', () => {
	for (const sign of [1, -1]) {
		const { sketch, pt, click, constraints } = scene(new ArcTool('three_point'));
		sketch.addCircle(pt(-60, 30).id, 20);
		click(28, 30);
		click(52, 30);
		click(40, 30 + sign * 4.1);
		assert.deepEqual(constraints(), ['equal_radius']);
		const [arc] = sketch.arcs.values();
		assert.ok(Math.abs(arc.radius - 20) < 1e-6);
		assert.ok(sketch.points.get(arc.centerId)!.distanceTo(new Vec2(40, 30 - sign * 16)) < 1e-6);
	}
});

test('a three-point arc ignores an impossible radius and respects a locked sweep', () => {
	for (const lock of [true, false]) {
		const tool = new ArcTool('three_point');
		const { sketch, pt, click, constraints } = scene(tool);
		sketch.addCircle(pt(-60, 30).id, lock ? 20 : 19.8);
		click(20, 30);
		click(60, 30);
		if (lock) {
			tool.popup.setValue('angle', 180);
			tool.popup.setLocked('angle', true);
		}
		click(40, 50);
		assert.ok(!constraints().includes('equal_radius'));
		assert.equal(sketch.arcs.size, 1);
	}
});

test('equal radius preserves tangency to both lines when drawing a two-tangent circle', () => {
	const tool = new CircleTool();
	const { sketch, pt, click, hover, constraints } = scene(tool);
	tool.setMode('two_tangent');
	sketch.addCircle(pt(-60, 30).id, 20);
	const corner = pt(20, 10);
	hover.id = sketch.addLine(corner.id, pt(70, 10).id).id;
	click(45, 10);
	hover.id = sketch.addLine(corner.id, pt(20, 60).id).id;
	click(20, 35);
	click(40.5, 30.5);
	assert.deepEqual(constraints(), ['equal_radius', 'tangent_line_circle', 'tangent_line_circle']);
	const circle = [...sketch.circles.values()].at(-1)!;
	assert.equal(circle.radius, 20);
	assert.ok(sketch.points.get(circle.centerId)!.distanceTo(new Vec2(40, 30)) < 1e-6);
});

test('a tangent arc matches radius while keeping the start point and tangent', () => {
	const { sketch, pt, click, constraints } = scene(new ArcTool('tangent'));
	sketch.addCircle(pt(-60, 30).id, 20);
	const start = pt(30, 10);
	sketch.addLine(pt(10, 10).id, start.id);
	click(30, 10);
	click(50.5, 30.5);
	assert.deepEqual(constraints(), ['equal_radius', 'tangent_line_circle']);
	const [arc] = sketch.arcs.values();
	assert.equal(arc.startPointId, start.id);
	assert.equal(arc.radius, 20);
	assert.ok(sketch.points.get(arc.endPointId)!.distanceTo(new Vec2(50, 30)) < 1e-6);
});

test('previews highlight the guide and draw compact symbols without text', () => {
	const tool = new CircleTool();
	const { sketch, pt, click, event, viewport } = scene(tool);
	sketch.addCircle(pt(40, 30).id, 8);
	sketch.addArc(pt(-60, 30).id, pt(-40, 30).id, pt(-60, 50).id, 20, false);
	const preview = (x: number, y: number) => {
		const pointer = event(x, y);
		const elements: Record<string, string>[] = [];
		const previous = globalThis.document;
		try {
			globalThis.document = {
				createElementNS: (_: string, tag: string) => {
					const attrs: Record<string, string> = { tag };
					elements.push(attrs);
					return { style: {}, setAttribute: (key: string, value: string) => (attrs[key] = value) };
				},
			} as unknown as Document;
			tool.renderPreview({
				sketch,
				viewport,
				cursorScreen: pointer.screen,
				cursorWorld: pointer.world,
				snap: pointer.snap,
				isConstruction: false,
				targetGroup: { appendChild() {} } as unknown as SVGGElement,
			});
		} finally {
			globalThis.document = previous;
		}
		assert.ok(elements.every(el => el.tag !== 'text'));
		return elements;
	};
	const center = preview(40, 30);
	assert.ok(center.some(el => el.tag === 'circle' && el.r === '24'));
	assert.ok(center.some(el => el.d?.includes('a6 6')));
	click(40, 30);
	const edge = preview(60.7, 30);
	assert.ok(edge.some(el => el.tag === 'circle' && el.r === '60'));
	assert.ok(edge.some(el => el.tag === 'path' && el['stroke-width'] === '3'));
	assert.ok(edge.some(el => el.d === 'M-5 -2.5 H5 M-5 2.5 H5'));
});

test('Enter uses the typed diameter and waits for the second endpoint in two-point mode', () => {
	for (const mode of ['center_diameter', 'two_point', 'three_point'] as const) {
		const tool = new CircleTool();
		const { sketch, pt, click, move, enter, constraints } = scene(tool);
		tool.setMode(mode);
		sketch.addCircle(pt(-60, 30).id, 20);
		click(mode === 'center_diameter' ? 40 : 20, 30);
		if (mode === 'three_point') click(40, 50);
		move(60.5, 30);
		tool.popup.setValue('radius', 41);
		tool.popup.setLocked('radius', true);
		enter();
		if (mode === 'two_point') {
			assert.equal(sketch.circles.size, 1);
			assert.ok(tool.popup.isOpen());
			click(20, 70);
		}
		assert.equal(tool.step, 0);
		assert.deepEqual(constraints(), ['radius']);
		const circle = [...sketch.circles.values()].at(-1)!;
		assert.equal(circle.radius, 20.5);
		if (mode === 'two_point') assert.ok(sketch.points.get(circle.centerId)!.distanceTo(new Vec2(20, 50.5)) < 1e-6);
	}
});

test('moving beyond a guide before clicking drops the previewed match', () => {
	const tool = new CircleTool();
	const { sketch, pt, click, move, constraints } = scene(tool);
	sketch.addCircle(pt(-60, 30).id, 20);
	click(40, 30);
	move(60.5, 30);
	assert.equal(tool.popup.getNumericValue('radius'), 40);
	click(65, 30);
	assert.equal([...sketch.circles.values()].at(-1)!.radius, 25);
	assert.deepEqual(constraints(), []);
});
