import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Viewport } from '../src/canvas/viewport';
import { SketchDocument } from '../src/model/sketch';

const centerOf = (viewport: Viewport) => viewport.screenToWorld({ x: viewport.width / 2, y: viewport.height / 2 });

describe('Saved camera', () => {
	it('keeps the view centered when the file is opened in a canvas of another size', () => {
		const saved = new Viewport(746, 780);
		saved.zoom = 2;
		saved.pan(30, -50);
		const center = centerOf(saved);

		const sketch = new SketchDocument();
		sketch.addPoint({ x: 0, y: 0 });
		const { viewport: state } = new SketchDocument().importSVG(sketch.exportSVG(saved.getState()));
		assert.ok(state);

		const opened = new Viewport(1492, 900);
		assert.equal(opened.restoreState(state), true);
		assert.deepEqual([opened.width, opened.height], [1492, 900]);
		assert.ok(centerOf(opened).distanceTo(center) < 1e-9);
		// The height limits the zoom that shows the whole saved area.
		assert.ok(Math.abs(opened.zoom - (2 * 900) / 780) < 1e-9);
	});

	it('restores the exact camera in a canvas of the same size', () => {
		const saved = new Viewport(746, 780);
		saved.pan(30, -50);
		const opened = new Viewport(746, 780);
		assert.equal(opened.restoreState(saved.getState()), true);
		assert.deepEqual(opened.getState(), saved.getState());
	});

	it('rejects a state without a canvas size and leaves the camera alone', () => {
		const viewport = new Viewport(1000, 700);
		const before = viewport.getState();
		assert.equal(viewport.restoreState({ panX: 373, panY: 390, zoom: 2 }), false);
		assert.deepEqual(viewport.getState(), before);
	});
});
