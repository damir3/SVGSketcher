import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyAutoOrientation, applySnapConstraint, computeAxisSnappedWorldPos } from '../src/canvas/snapping';
import { findSnapTarget } from '../src/canvas/snapping';
import type { ToolContext, ToolMouseEvent } from '../src/canvas/tools/types';
import { ArcTool } from '../src/canvas/tools/primitives/arc';
import { CircleTool } from '../src/canvas/tools/primitives/circle';
import { LineTool } from '../src/canvas/tools/primitives/line';
import { RectangleTool } from '../src/canvas/tools/primitives/rectangle';
import { MirrorTool } from '../src/canvas/tools/modify/mirror';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { buildTraceGeometry } from '../src/model/imageTrace/build';
import { traceImage } from '../src/model/imageTrace/trace';
import { cloneTraceSettings, DEFAULT_TRACE_SETTINGS } from '../src/model/imageTrace/types';
import { setAutoConstraintEnabled } from '../src/settings/preferences';

// Off by default.
setAutoConstraintEnabled('equal', true);

type XY = [number, number];

function scene() {
	const sketch = new SketchDocument();
	const viewport = new Viewport();
	viewport.zoom = 3;
	/** Clicks through the points with the snapping the canvas uses. */
	function draw(tool: any, ...points: XY[]) {
		const snapAt = (screen: Vec2) => {
			const mode = tool.shouldSnap();
			if (mode === false) return null;
			return findSnapTarget(sketch, viewport, screen, {
				activeTool: tool.id,
				isSnappingEnabled: true,
				isSnapModifierPressed: false,
				allowGrid: mode !== 'no-grid',
				alignment: tool.getAlignmentMode?.(),
			});
		};
		tool.activate({
			sketch,
			viewport,
			renderer: { clearPreviews() {}, renderSnapIndicator() {} },
			lineType: 'solid',
			isConstructionMode: false,
			isSnappingEnabled: true,
			isSnapModifierPressed: false,
			requestRender() {},
			setTool() {},
			setCursor() {},
			showToast() {},
			findSnap: snapAt,
			findPointNear: () => null,
			applySnapConstraintIfNeeded: (id: string, snap: ToolMouseEvent['snap']) => applySnapConstraint(sketch, id, snap),
			applyAutoOrientationConstraint: (a: string, b: string) => applyAutoOrientation(sketch, a, b),
			getAxisSnappedWorldPos: (a: Vec2, b: Vec2, snap: ToolMouseEvent['snap']) =>
				computeAxisSnappedWorldPos(a, b, snap, false),
		} as unknown as ToolContext);
		for (const [x, y] of points) {
			const world = new Vec2(x, y);
			const screen = viewport.worldToScreen(world);
			const event = () => {
				const snap = snapAt(screen);
				return {
					raw: { preventDefault() {} },
					screen,
					client: screen,
					world,
					snap,
					effectiveWorld: snap?.worldPos ?? world,
					effectiveScreen: snap?.screenPos ?? screen,
				};
			};
			tool.onMouseMove(event());
			tool.onMouseDown(event());
		}
		return tool;
	}
	const added = (action: () => void) => {
		const before = new Set(sketch.constraints.keys());
		action();
		return [...sketch.constraints.values()].filter(c => !before.has(c.id) && !c.isInternalConstraint?.(sketch));
	};
	const types = (action: () => void) =>
		added(action)
			.map(c => c.type)
			.filter(type => type !== 'arc_endpoints');
	return { sketch, viewport, draw, types };
}

describe('Inferred constraints that the sketch already ensures', () => {
	it('adds no horizontal between the midpoints of opposite rectangle sides, and undo removes the line', () => {
		const { sketch, draw, types } = scene();
		draw(new RectangleTool('corner'), [30, 30], [130, 90]);
		const before = sketch.takeSnapshot();
		const line = new LineTool();
		assert.deepEqual(
			types(() => draw(line, [30, 60], [130, 60])),
			['midpoint', 'midpoint']
		);
		line.cancel();
		assert.ok(sketch.undo());
		assert.deepEqual(sketch.takeSnapshot(), before);
	});

	it('adds no horizontal over the implied side of a center rectangle', () => {
		const { draw, types } = scene();
		draw(new RectangleTool('center'), [70, 70], [120, 100]);
		assert.deepEqual(
			types(() => draw(new LineTool(), [20, 40], [120, 40])),
			[]
		);
	});

	it('adds no horizontal between fixed points', () => {
		const { sketch, draw, types } = scene();
		sketch.addPoint({ x: 61, y: 62 }, true);
		sketch.addPoint({ x: 161, y: 62 }, true);
		assert.deepEqual(
			types(() => draw(new LineTool(), [61, 62], [161, 62])),
			[]
		);
	});

	it('keeps horizontal between points that only happen to be level', () => {
		const { sketch, draw, types } = scene();
		sketch.addPoint({ x: 61, y: 62 });
		sketch.addPoint({ x: 161, y: 62 });
		assert.deepEqual(
			types(() => draw(new LineTool(), [61, 62], [161, 62])),
			['horizontal']
		);
	});

	it('does not put the second end of a horizontal line on the axis that holds the first', () => {
		const { sketch, types } = scene();
		const a = sketch.addPoint({ x: 30, y: 0 });
		const b = sketch.addPoint({ x: 90, y: 0 });
		sketch.addHorizontalConstraint(a.id, b.id);
		const snapToAxis = (id: string) => {
			sketch.beginTransaction();
			applySnapConstraint(sketch, id, { type: 'line', id: 'axis_x', worldPos: new Vec2(), screenPos: new Vec2() });
			sketch.commitTransaction();
		};
		assert.deepEqual(
			types(() => snapToAxis(a.id)),
			['point_on_line']
		);
		assert.deepEqual(
			types(() => snapToAxis(b.id)),
			[]
		);
		// A constraint the user asks for is not an inferred one.
		assert.ok(sketch.addPointOnAxisConstraint(b.id, 'x'));
	});

	it('attaches an arc over a concentric circle only once', () => {
		const { sketch, draw, types } = scene();
		draw(new CircleTool('center_diameter'), [61, 62], [91, 62]);
		const radius = [...sketch.circles.values()][0].radius;
		const on = (angle: number): XY => [61 + radius * Math.cos(angle), 62 + radius * Math.sin(angle)];
		assert.deepEqual(
			types(() => draw(new ArcTool('center'), [61, 62], on(0.4), on(2))),
			['point_on_circle', 'concentric']
		);
	});

	it('mirrors an arc without Equal but keeps it for a circle', () => {
		const { sketch, draw, types } = scene();
		const point = (x: number, y: number) => sketch.addPoint({ x, y }).id;
		const arc = sketch.addArc(point(60, 60), point(90, 60), point(60, 90), 30, false);
		const circle = sketch.addCircle(point(40, 20), 10);
		const mirror = (id: string) => {
			const tool = draw(new MirrorTool());
			tool.state.selectedObjectIds = new Set([id]);
			tool.state.mirrorLineId = 'axis_y';
			tool.executeMirror();
		};
		assert.deepEqual(
			types(() => mirror(arc.id)),
			['symmetry', 'symmetry', 'symmetry']
		);
		const copy = [...sketch.arcs.values()].at(-1)!;
		sketch.addRadiusConstraint(arc.id, 24);
		sketch.solve();
		assert.ok(Math.abs(copy.radius - 24) < 1e-4);
		assert.deepEqual(
			types(() => mirror(circle.id)),
			['symmetry', 'equal_radius']
		);
	});

	it('traces a rectangle without Equal on its opposite sides', () => {
		const { sketch } = scene();
		const [width, height] = [200, 160];
		const gray = new Float32Array(width * height).map((_, i) => {
			const [x, y] = [i % width, Math.floor(i / width)];
			return x > 20 && x < 160 && y > 30 && y < 120 ? 0 : 255;
		});
		const settings = cloneTraceSettings(DEFAULT_TRACE_SETTINGS);
		Object.assign(settings.constraints, { parallelPerpendicular: true, equal: true, concentric: true });
		const image = sketch.addImage({ id: 'I', fileName: 'r.png', x: 0, y: 0, width, height, angle: 0, opacity: 1 });
		const result = traceImage({ gray, width, height, yScale: 1, pixelSize: 1 }, settings);
		const built = buildTraceGeometry(sketch, result, image, settings);
		assert.deepEqual([...sketch.constraints.values()].map(c => c.type).sort(), [
			'horizontal',
			'horizontal',
			'vertical',
			'vertical',
		]);
		assert.equal(built.constraints.added, 4);
	});
});
