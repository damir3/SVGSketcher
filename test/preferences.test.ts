import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
	applyAutoOrientation,
	applySnapConstraint,
	computeAxisSnappedWorldPos,
	findSnapTarget,
} from '../src/canvas/snapping';
import { ArcTool, CircleTool, LineTool } from '../src/canvas/tools';
import type { SnapResult, ToolContext, ToolMouseEvent } from '../src/canvas/tools/types';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import type { InspectorContext } from '../src/ui/panels/inspector/types';
import {
	AUTO_CONSTRAINTS,
	initPreferences,
	isAnnotationEnabled,
	isAutoConstraintEnabled,
	resetPreferences,
	setAnnotationEnabled,
	setAutoConstraintEnabled,
	type AutoConstraint,
} from '../src/settings/preferences';

beforeEach(() => resetPreferences());

function scene(tool: LineTool | CircleTool | ArcTool) {
	const sketch = new SketchDocument();
	const viewport = new Viewport();
	viewport.zoom = 3;
	const line = (x1: number, y1: number, x2: number, y2: number) =>
		sketch.addLine(sketch.addPoint({ x: x1, y: y1 }, true).id, sketch.addPoint({ x: x2, y: y2 }, true).id);
	const circle = (x: number, y: number, r: number) => sketch.addCircle(sketch.addPoint({ x, y }, true).id, r);
	tool.activate({
		sketch,
		viewport,
		lineType: 'solid',
		isSnappingEnabled: true,
		isSnapModifierPressed: false,
		renderer: { clearPreviews() {} },
		requestRender() {},
		setTool() {},
		setCursor() {},
		showToast() {},
		applySnapConstraintIfNeeded: (id: string, snap: SnapResult | null) => applySnapConstraint(sketch, id, snap),
		applyAutoOrientationConstraint: (a: string, b: string) => applyAutoOrientation(sketch, a, b),
		getAxisSnappedWorldPos: (a: Vec2, b: Vec2, snap: SnapResult | null) =>
			computeAxisSnappedWorldPos(a, b, snap, false),
	} as unknown as ToolContext);
	/** Clicks through the points and returns the types of the constraints this added. */
	const draw = (...points: [number, number][]) => {
		const before = new Set(sketch.constraints.keys());
		for (const [x, y] of points) {
			const world = new Vec2(x, y);
			const screen = viewport.worldToScreen(world);
			const mode = tool.shouldSnap?.() ?? true;
			const snap =
				mode === false
					? null
					: findSnapTarget(sketch, viewport, screen, {
							activeTool: tool.id,
							isSnappingEnabled: true,
							isSnapModifierPressed: false,
							allowGrid: false,
							alignment: tool.getAlignmentMode?.(),
						});
			const event = {
				raw: { preventDefault() {} },
				screen,
				client: screen,
				world,
				snap,
				effectiveWorld: snap?.worldPos ?? world,
			} as unknown as ToolMouseEvent;
			tool.onMouseMove(event);
			tool.onMouseDown(event);
		}
		tool.cancel();
		return [...sketch.constraints.values()]
			.filter(c => !before.has(c.id) && c.type !== 'arc_endpoints')
			.map(c => c.type)
			.sort();
	};
	return { sketch, line, circle, draw };
}

test('only Equal is off by default', () => {
	assert.deepEqual(
		AUTO_CONSTRAINTS.filter(({ id }) => !isAutoConstraintEnabled(id)).map(({ id }) => id),
		['equal']
	);
});

const cases: { id: AutoConstraint; type: string; draw: () => string[] }[] = [
	{
		id: 'orientation',
		type: 'horizontal',
		draw: () => scene(new LineTool()).draw([13, 17], [63, 17.3]),
	},
	{
		id: 'alignment',
		type: 'vertical',
		draw: () => {
			const s = scene(new LineTool());
			s.sketch.addPoint({ x: 13, y: -47 }, true);
			return s.draw([13.4, 17], [63, 41]);
		},
	},
	{
		id: 'parallel',
		type: 'parallel',
		draw: () => {
			const s = scene(new LineTool());
			s.line(-90, -10, -10, 50);
			return s.draw([13, 17], [53.1, 46.8]);
		},
	},
	{
		id: 'perpendicular',
		type: 'perpendicular',
		draw: () => {
			const s = scene(new LineTool());
			s.line(-90, -10, -10, 50);
			return s.draw([13, 17], [43.1, -22.8]);
		},
	},
	{
		id: 'tangent',
		type: 'tangent_line_circle',
		draw: () => {
			const s = scene(new LineTool());
			s.circle(60, 20, 20);
			// The contact seen from (-40, 20) is at (56, 20 ± 19.6).
			return s.draw([-40, 20], [56.2, 39.7]);
		},
	},
	{
		id: 'midpoint',
		type: 'midpoint',
		draw: () => {
			const s = scene(new LineTool());
			s.line(-90, -10, -10, 50);
			return s.draw([-50, 20], [13, 71]);
		},
	},
	{
		id: 'equal',
		type: 'equal_length',
		draw: () => {
			const s = scene(new LineTool());
			s.line(-90, -10, -10, 50);
			return s.draw([13, 17], [113.6, 20]);
		},
	},
	{
		id: 'equal',
		type: 'equal_radius',
		draw: () => {
			const s = scene(new CircleTool());
			s.circle(-60, 30, 20);
			return s.draw([40, 37], [60.6, 37]);
		},
	},
	{
		id: 'equal',
		type: 'equal_radius',
		draw: () => {
			const s = scene(new ArcTool());
			s.circle(-60, 30, 20);
			return s.draw([40, 37], [60.6, 37], [47, 60]);
		},
	},
];

for (const [index, { id, type, draw }] of cases.entries()) {
	test(`${id} switch adds or omits ${type} (${index + 1})`, () => {
		setAutoConstraintEnabled(id, true);
		assert.ok(draw().includes(type), `on: ${draw()}`);
		setAutoConstraintEnabled(id, false);
		assert.ok(!draw().includes(type), `off: ${draw()}`);
	});
}

test('a line keeps the drawn length and a circle the drawn radius while Equal is off', () => {
	const lines = scene(new LineTool());
	lines.line(-90, -10, -10, 50);
	lines.draw([13, 17], [113.6, 40]);
	const last = [...lines.sketch.lines.values()].at(-1)!;
	const length = lines.sketch.getPoint(last.p1Id)!.distanceTo(lines.sketch.getPoint(last.p2Id)!);
	assert.ok(Math.abs(length - Math.hypot(100.6, 23)) < 1e-9);

	const circles = scene(new CircleTool());
	circles.circle(-60, 30, 20);
	circles.draw([40, 37], [60.6, 37]);
	assert.ok(Math.abs([...circles.sketch.circles.values()].at(-1)!.radius - 20.6) < 1e-9);
});

test('a point placed at a midpoint stays on the line while Midpoint is off', () => {
	const s = scene(new LineTool());
	s.line(-90, -10, -10, 50);
	setAutoConstraintEnabled('midpoint', false);
	assert.ok(s.draw([-50.3, 20.1], [13, 71]).includes('point_on_line'));
	const last = [...s.sketch.lines.values()].at(-1)!;
	assert.ok(s.sketch.getPoint(last.p1Id)!.distanceTo(new Vec2(-50, 20)) < 1e-6);
});

test('a parallel to a horizontal line is offered once Horizontal / Vertical is off', () => {
	const draw = () => {
		const s = scene(new LineTool());
		s.line(-90, -30, -10, -30);
		return s.draw([13, 17], [63, 17.3]);
	};
	assert.deepEqual(draw(), ['horizontal']);
	setAutoConstraintEnabled('orientation', false);
	assert.deepEqual(draw(), ['parallel']);
});

test('a guide from another point still works while Horizontal / Vertical is off', () => {
	setAutoConstraintEnabled('orientation', false);
	const s = scene(new LineTool());
	const guide = s.sketch.addPoint({ x: 63, y: -47 }, true);
	assert.deepEqual(s.draw([13, 17], [63.4, 17.3]), ['vertical']);
	const end = s.sketch.getPoint([...s.sketch.lines.values()].at(-1)!.p2Id)!;
	assert.ok(end.distanceTo(new Vec2(guide.x, 17.3)) < 1e-9);
});

test('the Center Mark checkbox goes when it is off, and stays on a curve that has a mark', () => {
	const sketch = new SketchDocument();
	const circle = sketch.addCircle(sketch.addPoint({ x: 0, y: 0 }).id, 5);
	const hasCheckbox = () =>
		circle.sidebarPanel
			.render({ sketch, renderConstraintsSublist: () => '' } as unknown as InspectorContext)
			.includes('insp-center-mark');
	assert.ok(hasCheckbox());
	setAnnotationEnabled('centerLines', false);
	assert.ok(!hasCheckbox());
	sketch.setCenterMark(circle.id, true);
	assert.ok(hasCheckbox());
	sketch.setCenterMark(circle.id, false);
	assert.ok(!hasCheckbox());
});

test('preferences are stored, and invalid stored values keep the defaults', () => {
	const values = new Map<string, string>();
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
	Object.defineProperty(globalThis, 'localStorage', {
		configurable: true,
		value: {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => values.set(key, value),
		},
	});
	try {
		setAutoConstraintEnabled('equal', true);
		setAutoConstraintEnabled('parallel', false);
		const [key, saved] = [...values][0];
		resetPreferences();
		values.set(key, saved);
		initPreferences();
		assert.equal(isAutoConstraintEnabled('equal'), true);
		assert.equal(isAutoConstraintEnabled('parallel'), false);

		values.set(key, '{"autoConstraints":{"equal":"yes","tangent":false}}');
		initPreferences();
		assert.equal(isAutoConstraintEnabled('equal'), false);
		assert.equal(isAutoConstraintEnabled('tangent'), false);
		assert.equal(isAutoConstraintEnabled('parallel'), true);

		// Preferences saved before annotations could be switched, in an editor of a 3D model.
		initPreferences({ annotations: false });
		assert.equal(isAnnotationEnabled('leader'), false);
		assert.equal(isAutoConstraintEnabled('tangent'), false);
		setAnnotationEnabled('leader', true);
		initPreferences({ annotations: false });
		assert.equal(isAnnotationEnabled('leader'), true);
		assert.equal(isAnnotationEnabled('centerLines'), false);
		resetPreferences();
		assert.equal(isAnnotationEnabled('leader'), false);

		for (const invalid of ['{', 'null', '[]']) {
			values.set(key, invalid);
			initPreferences();
			assert.equal(isAutoConstraintEnabled('tangent'), true);
			assert.equal(isAutoConstraintEnabled('equal'), false);
			assert.equal(isAnnotationEnabled('leader'), true);
		}
	} finally {
		if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
		else delete (globalThis as { localStorage?: unknown }).localStorage;
	}
});
