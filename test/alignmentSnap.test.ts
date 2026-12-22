import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CanvasInteraction } from '../src/canvas/interaction';
import type { SVGRenderer } from '../src/canvas/renderer';
import { Viewport } from '../src/canvas/viewport';
import { ArcTool, CircleTool, LineTool, type ToolType } from '../src/canvas/tools';
import { Vec2 } from '../src/math/vector';
import { FIXED_REFERENCE_PREFIX, SketchDocument } from '../src/model/sketch';
import { SketchPoint } from '../src/model/types';
import { setAutoConstraintEnabled } from '../src/settings/preferences';

// Off by default.
setAutoConstraintEnabled('equal', true);

function scene(tool: ToolType = 'point') {
	const sketch = new SketchDocument();
	const viewport = new Viewport(800, 600);
	viewport.zoom = 4;
	const svg = {
		style: {},
		classList: { toggle() {}, remove() {} },
		addEventListener() {},
		getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
	} as unknown as SVGSVGElement;
	const renderer = {
		previewGroup: { appendChild() {} },
		clearPreviews() {},
		render() {},
		renderSnapIndicator() {},
		updateRegionHover() {},
		offsetGizmoHandles: [],
	} as unknown as SVGRenderer;
	const previous = globalThis.window;
	const keyboard = new EventTarget();
	let canvas: CanvasInteraction;
	try {
		globalThis.window = keyboard as Window & typeof globalThis;
		canvas = new CanvasInteraction(svg, sketch, viewport, renderer);
	} finally {
		globalThis.window = previous;
	}
	canvas.render = () => {};
	canvas.setTool(tool);
	const active = canvas.activeToolInstance!;
	const pt = (x: number, y: number) => sketch.addPoint({ x, y }, true);
	const event = (x: number, y: number) => {
		const screen = viewport.worldToScreen({ x, y });
		return canvas.createToolMouseEvent({ clientX: screen.x, clientY: screen.y, preventDefault() {} } as MouseEvent);
	};
	const click = (x: number, y: number) => active.onMouseDown!(event(x, y));
	const snap = (x: number, y: number) => event(x, y).snap;
	const enter = () => active.onKeyDown!({ key: 'Enter', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
	const constraints = () => [...sketch.constraints.values()].map(c => c.type).sort();
	return { sketch, viewport, canvas, keyboard, active, pt, event, click, snap, enter, constraints };
}

test('crossing guides take X from a vertex and Y from a circle center, and survive undo, redo and SVG', () => {
	const { sketch, pt, click, snap, constraints } = scene();
	const a = pt(12, -30),
		b = pt(-40, 25);
	sketch.addLine(a.id, pt(50, -50).id);
	sketch.addCircle(b.id, 10);
	const before = sketch.takeSnapshot();
	const result = snap(12.75, 24.25);
	assert.deepEqual(result?.alignment, { x: a.id, y: b.id });
	assert.deepEqual(result?.worldPos, new Vec2(12, 25));
	assert.deepEqual(sketch.takeSnapshot(), before);
	click(12.75, 24.25);
	assert.deepEqual(constraints(), ['horizontal', 'vertical']);
	const id = [...sketch.points.keys()].at(-1)!;
	assert.ok(sketch.undo());
	assert.deepEqual(sketch.takeSnapshot(), before);
	assert.ok(sketch.redo());
	const restored = new SketchDocument();
	assert.ok(restored.importSVG(sketch.exportSVG()).success);
	restored.points.get(a.id)!.x += 4;
	restored.points.get(b.id)!.y -= 2;
	restored.solve();
	assert.ok(restored.points.get(id)!.distanceTo(new Vec2(16, 23)) < 1e-5);
});

test('one guide leaves the other coordinate free, even near grid nodes', () => {
	const { pt, click, snap, sketch, constraints } = scene();
	const anchor = pt(-40, 20.5);
	const result = snap(30.25, 20.1);
	assert.equal(result?.alignment?.y, anchor.id);
	assert.deepEqual(result?.worldPos, new Vec2(30.25, 20.5));
	click(30.25, 20.1);
	assert.deepEqual(constraints(), ['horizontal']);
	assert.equal(sketch.lastSolverResult?.degreesOfFreedom, 1);
});

test('alignment uses screen distance, breaks ties by proximity and ignores off-screen sources', () => {
	const { pt, snap, viewport } = scene();
	pt(-200, 15);
	pt(-70, 15.25);
	const near = pt(-20, 15.25);
	const closerAxis = pt(52, 15.75);
	assert.equal(snap(25, 15)?.alignment?.y, near.id);
	assert.equal(snap(25, 15.7)?.alignment?.y, closerAxis.id);
	assert.equal(snap(25, 16.6)?.alignment?.y, closerAxis.id);
	viewport.zoom = 6;
	assert.equal(snap(25, 16.6)?.alignment, undefined);
});

test('points, curve features, edges and axes win over alignment, which can be disabled', () => {
	const { pt, snap, sketch, canvas, viewport } = scene();
	pt(-25, 20);
	const a = pt(20, 10),
		b = pt(20, 30);
	const line = sketch.addLine(a.id, b.id);
	assert.equal(snap(20, 10)?.id, a.id);
	assert.equal(snap(20.25, 20)?.feature?.kind, 'midpoint');
	pt(-20, 26);
	assert.equal(snap(20.25, 26)?.id, line.id);
	assert.equal(snap(1, 26)?.id, 'axis_y');
	assert.ok(snap(40, 26)?.alignment);
	canvas.toggleSnapping();
	assert.equal(snap(40, 26), null);
	canvas.toggleSnapping();
	assert.equal(canvas.findSnap(viewport.worldToScreen({ x: 40, y: 26 }), a.id)?.alignment, undefined);
	canvas['isSnapModifierPressed'] = true;
	assert.equal(snap(40, 26), null);
});

test('fixed external vertices drive alignment and remain external', () => {
	const { sketch, canvas, click, constraints } = scene();
	const id = FIXED_REFERENCE_PREFIX + 'vertex';
	const anchor = new SketchPoint(id, 32, -15, true);
	sketch.setFixedReferences([anchor]);
	canvas.snapReferences = { vertices: [anchor], curves: [] };
	click(32.25, 30);
	assert.deepEqual(constraints(), ['vertical']);
	assert.equal(sketch.points.size, 1);
	sketch.setFixedReferences([new SketchPoint(id, 37, -15, true)]);
	sketch.solve();
	assert.ok(Math.abs([...sketch.points.values()][0].x - 37) < 1e-5);
});

test('line accepts both guides on Enter and continues from the aligned end', () => {
	const { sketch, active, pt, click, event, enter, constraints } = scene('line');
	pt(35, -20);
	pt(-50, 42);
	pt(-36, 60);
	click(-36.5, -25);
	const tool = active as LineTool;
	tool.onMouseMove(event(35.5, 42.75));
	assert.equal(tool.popup.getNumericValue('length'), Number(Math.hypot(71, 67).toFixed(1)));
	enter();
	assert.ok(tool.popup.isOpen());
	tool.cancel();
	const [line] = sketch.lines.values();
	assert.ok(sketch.points.get(line.p1Id)!.distanceTo(new Vec2(-36, -25)) < 1e-6);
	assert.ok(sketch.points.get(line.p2Id)!.distanceTo(new Vec2(35, 42)) < 1e-6);
	assert.deepEqual(constraints(), ['horizontal', 'vertical', 'vertical']);
});

test('line can align with its start and a different point without duplicating auto orientation', () => {
	const { pt, click, constraints, active } = scene('line');
	pt(40, -40);
	click(-30, 20);
	click(40.25, 20.25);
	active.cancel?.();
	assert.deepEqual(constraints(), ['horizontal', 'vertical']);
});

for (const field of ['length', 'angle'] as const) {
	test('locked ' + field + ' overrides a previewed guide on Enter', () => {
		const { pt, click, active, event, enter, constraints } = scene('line');
		const tool = active as LineTool;
		pt(45, 60);
		click(-10, 15);
		const move = event(45.5, 40);
		assert.ok(move.snap?.alignment);
		tool.onMouseMove(move);
		tool.popup.setValue(field, field === 'angle' ? 35 : 60);
		tool.popup.setLocked(field, true, true);
		enter();
		tool.cancel();
		assert.deepEqual(constraints(), [field === 'angle' ? 'angle' : 'distance']);
	});
}

test('circle center follows both guides while its radius and diameter endpoints stay independent', () => {
	const { sketch, active, pt, snap, click, constraints } = scene('circle');
	const a = pt(30, -30),
		b = pt(-30, 20);
	click(30.25, 20.5);
	assert.equal(snap(50, 20.2), null);
	click(45, 20);
	const [circle] = sketch.circles.values();
	assert.equal(circle.radius, 15);
	assert.deepEqual(constraints(), ['horizontal', 'vertical']);
	a.x += 8;
	b.y -= 12;
	sketch.solve();
	assert.ok(sketch.points.get(circle.centerId)!.distanceTo(new Vec2(38, 8)) < 1e-5);
	(active as CircleTool).setMode('two_point');
	assert.equal(snap(38.5, 45)?.alignment, undefined);
});

test('arc center and endpoints use guides, with only one angular degree of freedom at the end', () => {
	const { sketch, pt, click, snap, constraints } = scene('arc');
	pt(20, -40);
	pt(-50, 30);
	pt(32, -50);
	pt(-60, 46);
	click(20.25, 29.75);
	click(40, 30.25);
	const end = snap(38.3, 54);
	assert.ok(end?.worldPos.distanceTo(new Vec2(32, 46))! < 1e-6);
	assert.ok(!!end?.alignment?.x !== !!end?.alignment?.y);
	click(38.3, 54);
	const [arc] = sketch.arcs.values();
	assert.equal(arc.radius, 20);
	assert.ok(sketch.points.get(arc.endPointId)!.distanceTo(new Vec2(32, 46)) < 1e-6);
	assert.equal(constraints().length, 5);
});

test('locked arc radius and sweep suppress incompatible guide suggestions', () => {
	const { active, pt, click, snap, constraints } = scene('arc');
	const tool = active as ArcTool;
	pt(40, -40);
	click(20, 20);
	tool.popup.setValue('radius', 23);
	tool.popup.setLocked('radius', true);
	assert.equal(snap(40, 30)?.alignment, undefined);
	click(40, 30);
	tool.popup.setValue('angle', 90);
	tool.popup.setLocked('angle', true);
	assert.equal(snap(20, 42)?.alignment, undefined);
	click(20, 42);
	assert.deepEqual(constraints(), ['angle', 'arc_endpoints', 'radius']);
});

test('three-point arc aligns the chord endpoints and ignores guides when setting curvature', () => {
	const { active, pt, click, snap, constraints } = scene('arc');
	(active as ArcTool).setMode('three_point');
	pt(15, 55);
	click(15.25, 20);
	click(45, 20.5);
	assert.equal(snap(15, 35), null);
	click(30, 35);
	assert.deepEqual(constraints(), ['arc_endpoints', 'horizontal', 'vertical']);
});

test('alignment does not steal Equal Radius when the start radius is horizontal', () => {
	const { sketch, pt, click, snap, constraints } = scene('arc');
	sketch.addCircle(pt(-40, -30).id, 20);
	click(20, 25);
	assert.equal(snap(40.5, 25), null);
	click(40.5, 25);
	click(32, 41);
	assert.equal([...sketch.arcs.values()][0].radius, 20);
	assert.deepEqual(constraints(), ['arc_endpoints', 'equal_radius']);
});

test('a tangent arc keeps its tangent and prefers Equal Radius over a nearby guide', () => {
	const { sketch, pt, active, click, constraints } = scene('arc');
	(active as ArcTool).setMode('tangent');
	sketch.addCircle(pt(-50, 30).id, 20);
	sketch.addLine(pt(10, 10).id, pt(30, 10).id);
	click(30, 10);
	click(50.5, 30.5);
	assert.deepEqual(constraints(), ['arc_endpoints', 'equal_radius', 'tangent_line_circle']);
});

test('hidden control points do not generate alignment guides', () => {
	const { sketch, pt, snap } = scene();
	const control = pt(20, -40);
	const spline = sketch.addControlSpline([pt(10, -30).id, control.id, pt(30, -35).id, pt(40, -30).id]);
	assert.equal(snap(20.5, 50)?.alignment, undefined);
	sketch.selection.splineIds.add(spline.id);
	assert.equal(snap(20.5, 50)?.alignment?.x, control.id);
});

test('cancelling an aligned start rolls back both constraints', () => {
	const { sketch, pt, active, click, constraints } = scene('line');
	pt(30, -40);
	pt(-20, 25);
	const before = sketch.takeSnapshot();
	click(30.25, 25.25);
	assert.deepEqual(constraints(), ['horizontal', 'vertical']);
	active.cancel?.();
	assert.deepEqual(sketch.takeSnapshot(), before);
});

test('an extension and a direction snap win over an unrelated point guide', () => {
	const { sketch, pt, active, click, constraints } = scene('line');
	sketch.addLine(pt(10, 10).id, pt(40, 30).id);
	pt(55, -20);
	click(55, 40);
	assert.deepEqual(constraints(), ['point_on_line']);
	active.cancel?.();
	pt(25, -30);
	click(-35, 15);
	click(25, 55.25);
	active.cancel?.();
	assert.deepEqual(constraints(), ['parallel']);
});

test('point and line draw two dashed guides to the exact intersection without text', () => {
	for (const type of ['point', 'line'] as const) {
		const { pt, canvas, viewport } = scene(type);
		pt(20, -20);
		pt(-30, 25);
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
			canvas.lastMouseScreen = viewport.worldToScreen({ x: 20.5, y: 25.5 });
			canvas.updateToolPreview();
		} finally {
			globalThis.document = previous;
		}
		const guides = elements.filter(el => el.tag === 'line' && el['stroke-dasharray']);
		assert.deepEqual(
			guides.map(el => [el.x1, el.y1, el.x2, el.y2]),
			[
				['480', '380', '480', '200'],
				['280', '200', '480', '200'],
			]
		);
		assert.ok(elements.every(el => el.tag !== 'text'));
	}
});

test('disabling snaps before Enter drops the pending arc alignment', () => {
	const { sketch, canvas, active, pt, click, event, enter, constraints } = scene('arc');
	const tool = active as ArcTool;
	pt(35, -40);
	click(15, 20);
	const move = event(35.5, 32);
	assert.ok(move.snap?.alignment);
	tool.onMouseMove(move);
	canvas.toggleSnapping();
	enter();
	click(8, 42);
	const [arc] = sketch.arcs.values();
	assert.ok(sketch.points.get(arc.startPointId)!.distanceTo(move.world) < 1e-6);
	assert.deepEqual(constraints(), ['arc_endpoints']);
});

test('locking a radius after hovering uses the raw pointer direction on Enter', () => {
	const { sketch, active, pt, click, event, enter, constraints } = scene('arc');
	const tool = active as ArcTool;
	pt(35, -40);
	click(15, 20);
	const move = event(35.5, 32);
	assert.ok(move.snap?.alignment);
	tool.onMouseMove(move);
	tool.popup.setValue('radius', 30);
	tool.popup.setLocked('radius', true, true);
	enter();
	click(8, 42);
	const [arc] = sketch.arcs.values();
	const center = new Vec2(15, 20);
	const expected = move.world.clone().sub(center).normalize().multiplyScalar(30).add(center);
	assert.ok(sketch.points.get(arc.startPointId)!.distanceTo(expected) < 1e-6);
	assert.deepEqual(constraints(), ['arc_endpoints', 'radius']);
});

test('pressing and releasing the snap modifier refreshes guides while a dimension input has focus', () => {
	const { canvas, keyboard, click, snap, pt, active, event, enter, constraints } = scene('line');
	pt(25, -35);
	click(-20, 20);
	const previews: boolean[] = [];
	canvas.updateToolPreview = () => previews.push(!!snap(25.5, 45)?.alignment);
	const key = canvas['isMac'] ? 'Meta' : 'Control';
	canvas.handleKeyDown({ key, target: { tagName: 'INPUT' } } as unknown as KeyboardEvent);
	active.onMouseMove!(event(25.5, 45));
	keyboard.dispatchEvent(Object.assign(new Event('keyup'), { key, ctrlKey: false, metaKey: false }));
	assert.deepEqual(previews, [false, true]);
	enter();
	active.cancel?.();
	assert.deepEqual(constraints(), ['vertical']);
});

test('the snapping toggle covers the grid and guides but keeps axes and curve features', () => {
	const { pt, snap, sketch, canvas } = scene();
	pt(-40, 20.5);
	sketch.addLine(pt(20, -31).id, pt(60, 47).id);
	assert.equal(snap(10.3, 70.3)?.type, 'grid');
	assert.ok(snap(-70.3, 20.2)?.alignment);
	canvas.toggleSnapping();
	assert.equal(snap(10.3, 70.3), null);
	assert.equal(snap(-70.3, 20.2), null);
	// On an axis the point stays under the cursor instead of moving to a grid line.
	const axis = snap(-50.3, 0.5);
	assert.equal(axis?.id, 'axis_x');
	assert.ok(axis!.worldPos.distanceTo({ x: -50.3, y: 0 }) < 1e-6);
	assert.equal(snap(40.2, 8.1)?.feature?.kind, 'midpoint');
});
