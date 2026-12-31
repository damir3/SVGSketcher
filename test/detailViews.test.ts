import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clipToCircle, drawDetail, flattenCurve } from '../src/canvas/detailDrawing';
import { hitDetail } from '../src/canvas/sheetPick';
import { DetailViewTool } from '../src/canvas/tools';
import { Viewport } from '../src/canvas/viewport';
import { getAllGeoCurves } from '../src/math/intersection';
import { findSketchRegions } from '../src/math/regions';
import { Vec2 } from '../src/math/vector';
import { detailCenter, type DetailView, keepOnPaper, moveDetail, readDetails } from '../src/model/detailViews';
import { exportSketchToDXF } from '../src/model/io/dxfExport';
import { type DrawingSheet, readSheet, sketchToPaper } from '../src/model/sheet';
import { SketchDocument } from '../src/model/sketch';

const detail: DetailView = { letter: 'A', center: { x: 60, y: 40 }, radius: 5, scale: '5:1', x: 150, y: 60 };
const paper: DrawingSheet = {
	...{ format: 'A4', landscape: false, scale: '1:1', standard: 'iso', language: 'en' },
	...{ x: -40, y: -150, fields: {} },
} as const;

/** A plate of 60 × 40 on a sheet, with a detail of its upper right corner. */
function plate(details: DetailView[] = [detail]) {
	const sketch = new SketchDocument();
	const corners = [
		[0, 0],
		[60, 0],
		[60, 40],
		[0, 40],
	].map(([x, y]) => sketch.addPoint(new Vec2(x, y)));
	corners.forEach((corner, i) => sketch.addLine(corner.id, corners[(i + 1) % 4].id));
	sketch.setSheet({ ...paper, ...(details.length && { details }) });
	return { sketch, corners, view: new Viewport(800, 600) };
}

describe('detail views', () => {
	it('clip lines to a circle', () => {
		const square = [
			[-10, 0],
			[10, 0],
			[10, 20],
			[-10, 20],
		].map(([x, y]) => new Vec2(x, y));
		const [run, ...others] = clipToCircle({ points: square, closed: true }, { x: 0, y: 0 }, 5);
		assert.equal(others.length, 0);
		assert.deepEqual(
			run.points.map(({ x, y }) => [x, y]),
			[
				[-5, 0],
				[5, 0],
			]
		);
		assert.equal(clipToCircle({ points: square, closed: true }, { x: 0, y: 10 }, 50)[0].closed, true);
		assert.deepEqual(clipToCircle({ points: square, closed: true }, { x: 0, y: 10 }, 5), []);
		// One line that begins inside is one line, not two.
		const corner = clipToCircle({ points: square, closed: true }, { x: -10, y: 0 }, 5);
		assert.equal(corner.length, 1);
		assert.equal(corner[0].points.length, 3);
	});

	it('turn curves into lines that lie close to them', () => {
		const sketch = new SketchDocument();
		sketch.addCircle(sketch.addPoint(new Vec2(3, 4)).id, 20);
		const [a, b, c] = [
			[20, 0],
			[0, 20],
			[0, 0],
		].map(([x, y]) => sketch.addPoint(new Vec2(x, y)));
		sketch.addArc(c.id, a.id, b.id, 20, false);
		for (const curve of getAllGeoCurves(sketch)) {
			const { points, closed } = flattenCurve(curve, 0.01);
			const { x, y } = (curve as any).center;
			points.slice(1).forEach((point, i) => {
				const middle = point.clone().lerp(points[i], 0.5);
				assert.ok(Math.abs(middle.distanceTo({ x, y }) - 20) <= 0.0101);
			});
			assert.equal(closed, curve.type === 'circle');
			if (!closed) {
				assert.ok(points[0].distanceTo(a) < 1e-9 && points.at(-1)!.distanceTo(b) < 1e-9);
				assert.ok(
					points.every(point => point.x > -1e-9 && point.y > -1e-9),
					'the shorter way'
				);
			}
		}
	});

	it('draw the part enlarged about its middle, with its hatching as far apart as on the drawing', () => {
		const { sketch } = plate();
		const regions = findSketchRegions(sketch);
		sketch.setHatches([{ curveIds: regions[0].curveIds, place: { x: 30, y: 20 }, angle: 0, spacing: 2 }]);
		const { lines, circles, texts } = drawDetail(sketch, sketch.sheet!, detail, regions);
		assert.deepEqual(
			circles!.map(({ x, y, radius }) => [x, y, radius]),
			[
				[100, 107, 5],
				[150, 60, 25],
			]
		);
		assert.deepEqual(
			texts.map(({ text }) => text),
			['A', 'A (5:1)']
		);
		const [solid, hatching] = lines;
		const ends = solid.paths.flatMap(({ points }) => points.map(({ x, y }) => `${Math.round(x)} ${Math.round(y)}`));
		assert.deepEqual(new Set(ends), new Set(['150 85', '150 60', '125 60']));
		const rows = hatching.paths.map(({ points }) => points[0].y).sort((a, b) => a - b);
		rows.slice(1).forEach((y, i) => assert.ok(Math.abs(y - rows[i] - 2) < 1e-6));
	});

	it('go along with a point, and stay where they are without it', () => {
		const { sketch, corners } = plate([{ ...detail, anchor: { id: '', x: 60, y: 40 } }]);
		const { sheet } = sketch;
		const anchored = { ...detail, anchor: { id: corners[2].id, x: 60, y: 40 } };
		sketch.setSheet({ ...sheet!, details: [anchored] });
		corners[2].set(70, 45);
		assert.deepEqual({ ...detailCenter(sketch, sketch.sheet!.details![0]) }, { x: 70, y: 45 });
		sketch.selectEntity(corners[2].id, 'point', false);
		sketch.deleteSelected();
		assert.deepEqual({ ...detailCenter(sketch, sketch.sheet!.details![0]) }, { x: 70, y: 45 });
	});

	it('are saved and undone with the sheet, and read with care', () => {
		const { sketch } = plate();
		const opened = new SketchDocument();
		assert.ok(opened.importSVG(sketch.exportSVG()).success);
		assert.deepEqual(opened.sheet, sketch.sheet);
		const wrong = [
			null,
			{ ...detail, letter: 'I' },
			{ ...detail, radius: 0 },
			{ ...detail, scale: '3' },
			detail,
			detail,
		];
		assert.deepEqual(readDetails(wrong), [detail]);
		assert.equal('details' in readSheet({ ...paper, details: 'x' })!, false);
	});

	it('are printed on the sheet and written to a DXF, and to no file without the sheet', () => {
		const { sketch } = plate();
		const page = sketch.exportSVG(undefined, 1, { sheet: true, metadata: false });
		assert.match(page, /<g id="details">.*A \(5:1\)/);
		assert.doesNotMatch(sketch.exportSVG(undefined, 1, { metadata: false }), /details/);
		const { content } = exportSketchToDXF(sketch, { sheet: true });
		assert.match(content, /8\r\ndetails\r\n370\r\n25\r\n100\r\nAcDbCircle/);
		assert.match(content, /1\r\nA \(5:1\)\r\n/);
		assert.doesNotMatch(exportSketchToDXF(sketch).content, /A \(5:1\)/);
	});

	it('are dragged by the view or by the circle, and stay on a smaller sheet', () => {
		const { sketch, view } = plate();
		const at = (x: number, y: number) => hitDetail(sketch, view, view.worldToScreen(new Vec2(x, y)));
		assert.deepEqual(at(65, 40), { letter: 'A', isPart: true });
		// The view is at 110, 87 in the sketch.
		assert.deepEqual(at(120, 90), { letter: 'A', isPart: false });
		assert.equal(at(20, 20), null);
		const { sheet } = sketch;
		const [moved] = moveDetail(sketch, sheet!, { letter: 'A', isPart: false }, { x: 5, y: 7 }).details!;
		assert.deepEqual([moved.x, moved.y, moved.center], [155, 53, detail.center]);
		const [part] = moveDetail(sketch, sheet!, { letter: 'A', isPart: true }, { x: -1, y: 0 }).details!;
		assert.deepEqual([part.x, part.y, part.center], [150, 60, { x: 59, y: 40 }]);
		const [kept] = keepOnPaper(paper, [{ ...detail, x: 900, y: -5 }]).details!;
		assert.ok(kept.x < 210 - 25 && kept.y > 25);
	});

	it('are added with three clicks', () => {
		const { sketch, view } = plate([]);
		const tool = new DetailViewTool();
		tool.activate({
			sketch,
			viewport: view,
			renderer: { clearPreviews: () => {} },
			requestRender: () => {},
			setCursor: () => {},
			showToast: () => {},
		} as any);
		const click = (x: number, y: number) => {
			const world = new Vec2(x, y);
			tool.onMouseDown({ world, effectiveWorld: world, screen: view.worldToScreen(world), raw: {} } as any);
		};
		click(60, 40);
		click(60, 40);
		click(66, 40);
		assert.equal(sketch.sheet!.details, undefined);
		click(100, 90);
		const [added] = sketch.sheet!.details!;
		const { x, y } = sketchToPaper(sketch.sheet!, { x: 100, y: 90 });
		assert.deepEqual([added.letter, added.radius, added.scale, added.x, added.y], ['A', 6, '2:1', x, y]);
		sketch.undo();
		assert.equal(sketch.sheet!.details, undefined);
	});
});
