import assert from 'node:assert/strict';
import { it } from 'node:test';
import { CanvasInteraction } from '../src/canvas/interaction';
import type { SVGRenderer } from '../src/canvas/renderer';
import { MirrorTool } from '../src/canvas/tools/modify/mirror';
import { OffsetTool } from '../src/canvas/tools/modify/offset';
import { Viewport } from '../src/canvas/viewport';
import { FIXED_REFERENCE_PREFIX, SketchDocument } from '../src/model/sketch';
import { SketchLine, SketchPoint } from '../src/model/types';

function fixedLine(name: string, x1: number, y1: number, x2: number, y2: number, construction = false) {
	const id = `${FIXED_REFERENCE_PREFIX}${name}`;
	const p1 = Object.freeze(new SketchPoint(`${id}:a`, x1, y1, true));
	const p2 = Object.freeze(new SketchPoint(`${id}:b`, x2, y2, true));
	const line = Object.freeze(
		new SketchLine({ id, p1Id: p1.id, p2Id: p2.id, lineType: construction ? 'construction' : 'solid' })
	);
	return [line, p1, p2] as const;
}

function canvasFor(sketch: SketchDocument) {
	const viewport = new Viewport(800, 600);
	viewport.zoom = 4;
	const svg = {
		style: {},
		classList: { toggle() {}, remove() {} },
		getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
		addEventListener() {},
	} as unknown as SVGSVGElement;
	const renderer = {
		clearPreviews() {},
		render() {},
		updateRegionHover() {},
		offsetGizmoHandles: [],
	} as unknown as SVGRenderer;
	const previousWindow = globalThis.window;
	const interaction = (() => {
		try {
			globalThis.window = new EventTarget() as Window & typeof globalThis;
			return new CanvasInteraction(svg, sketch, viewport, renderer);
		} finally {
			globalThis.window = previousWindow;
		}
	})();
	const click = (x: number, y: number) => {
		const screen = viewport.worldToScreen({ x, y });
		interaction['handleMouseDown']({ button: 0, clientX: screen.x, clientY: screen.y } as MouseEvent);
	};
	const hover = (x: number, y: number) =>
		interaction.highlightManager.update(interaction.activeToolInstance, viewport.worldToScreen({ x, y }));
	return { interaction, click, hover };
}

it('mirrors a fixed reference line across another fixed reference line', () => {
	const sketch = new SketchDocument();
	const source = fixedLine('source', 10, 50, 40, 50);
	const axis = (x: number) => fixedLine('axis', x, 20, x, 80, true);
	sketch.setFixedReferences([...source, ...axis(10)]);
	const { interaction, click, hover } = canvasFor(sketch);
	interaction.setTool('mirror');
	const tool = interaction.activeToolInstance as MirrorTool;
	assert.equal(hover(25, 50)?.id, source[0].id);
	click(25, 50);
	assert.deepEqual([...tool.state!.selectedObjectIds], [source[0].id]);
	tool.setPhase('mirror_line');
	click(10, 35);
	assert.equal(tool.state?.mirrorLineId, axis(10)[0].id);
	assert.equal(tool.executeMirror(), true);

	const snapshot = sketch.takeSnapshot();
	assert.equal(snapshot.lines.length, 1);
	assert.equal(snapshot.points.length, 2);
	const [copy] = snapshot.lines;
	const restored = new SketchDocument();
	restored.restoreSnapshot(snapshot);
	restored.setFixedReferences([...source, ...axis(12)]);
	restored.solve();
	assert.ok(Math.abs(restored.getPoint(copy.p1Id)!.x - 14) < 1e-4, 'Reflects the endpoint that was on the axis');
	assert.ok(Math.abs(restored.getPoint(copy.p2Id)!.x + 16) < 1e-4, 'Reflects the other endpoint');
});

it('offsets a chain of fixed reference lines using their coincident endpoints', () => {
	const sketch = new SketchDocument();
	const references = (y: number) => {
		const first = fixedLine('first', 10, y, 50, y, true);
		const second = fixedLine('second', 50, y, 50, y + 30);
		return [...first, ...second];
	};
	const fixed = references(20);
	sketch.setFixedReferences(fixed);
	const start = sketch.addPoint({ x: 10, y: 20 });
	const end = sketch.addPoint({ x: 50, y: 20 });
	const guide = sketch.addLine(start.id, end.id, 'construction');
	const { interaction, click, hover } = canvasFor(sketch);
	interaction.setTool('offset');
	const tool = interaction.activeToolInstance as OffsetTool;
	assert.equal(hover(30, 20)?.id, fixed[0].id);
	click(30, 20);
	assert.deepEqual(
		tool.chain?.items.map(item => item.id),
		[fixed[0].id, fixed[3].id]
	);
	assert.equal(tool.geomResult?.isValid, true);
	tool.commit();
	const snapshot = sketch.takeSnapshot();
	assert.equal(snapshot.lines.length, 3);
	const copy = snapshot.lines.find(line => line.id !== guide.id)!;
	const initialY = sketch.getPoint(copy.p1Id)!.y;
	assert.ok(Math.abs(Math.abs(initialY - 20) - 10) < 1e-4, 'Creates the requested offset distance');

	const restored = new SketchDocument();
	restored.restoreSnapshot(snapshot);
	restored.setFixedReferences(fixed.slice(0, 3));
	restored.solve();
	assert.deepEqual(
		[...restored.lines.keys()],
		snapshot.lines.map(line => line.id)
	);
	restored.setFixedReferences(references(25));
	restored.solve();
	assert.ok(Math.abs(restored.getPoint(copy.p1Id)!.y - (initialY + 5)) < 1e-4, 'Offset follows the moved reference');
});
