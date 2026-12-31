import assert from 'node:assert/strict';
import test from 'node:test';
import { CanvasInteraction } from '../src/canvas/interaction';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';

/** Presses twice on a line with a dimension. Tells whether its editor opens. */
function opensEditor({ gap, detail, distance = 0 }: { gap: number; detail: number; distance?: number }): boolean {
	const sketch = new SketchDocument();
	const viewport = new Viewport(800, 600);
	const a = sketch.addPoint(viewport.screenToWorld({ x: 200, y: 200 }));
	const b = sketch.addPoint(viewport.screenToWorld({ x: 400, y: 200 }));
	const line = sketch.addLine(a.id, b.id)!;
	sketch.addDistanceConstraint(a.id, b.id, a.distanceTo(b));
	let opened = false;
	const interaction: CanvasInteraction = Object.assign(Object.create(CanvasInteraction.prototype), {
		sketch,
		viewport,
		activeTool: 'select',
		lastClickTime: performance.now() - gap,
		lastClickPos: new Vec2(300 - distance, 200),
		svg: {
			style: {},
			getBoundingClientRect: () => ({ left: 0, top: 0 }),
			classList: { add() {}, remove() {} },
			querySelectorAll: () => [],
		},
		renderer: { clearPreviews() {} },
		highlightManager: { clear() {}, update() {} },
		render() {},
		regionPick: { clear() {} },
		sheetPick: { set() {} },
		onEditDimension: () => {
			opened = true;
		},
	});
	const lineEl = { getAttribute: (name: string) => (name === 'data-id' ? line.id : 'line') };
	const target = { getAttribute: () => null, closest: (selector: string) => (selector === '[data-id]' ? lineEl : null) };
	interaction['handleMouseDown']({
		clientX: 300,
		clientY: 200,
		button: 0,
		detail,
		target,
		preventDefault() {},
		stopPropagation() {},
	} as unknown as MouseEvent);
	return opened;
}

test('a double click edits a dimension at any speed that the system takes for one', () => {
	assert.ok(opensEditor({ gap: 16, detail: 2 }));
	assert.ok(opensEditor({ gap: 480, detail: 2 }));
	assert.ok(opensEditor({ gap: 200, detail: 1 }), 'the browser may lose count when it redraws');
});

test('two single clicks do not edit a dimension', () => {
	assert.ok(!opensEditor({ gap: 900, detail: 1 }));
	assert.ok(!opensEditor({ gap: 200, detail: 2, distance: 40 }));
});
