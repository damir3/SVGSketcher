import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drawSheet, paperViewport, sheetMarkup, zoneBorders } from '../src/canvas/sheetDrawing';
import { hitSheet, SheetPick } from '../src/canvas/sheetPick';
import { SelectTool } from '../src/canvas/tools/selection/select';
import { Viewport } from '../src/canvas/viewport';
import { AABB } from '../src/math/aabb';
import { Vec2 } from '../src/math/vector';
import { usualDetailScale } from '../src/model/detailViews';
import {
	type DrawingSheet,
	paperSize,
	isStandardScale,
	paperToSketch,
	readScale,
	readSheet,
	SHEET_FORMATS,
	type SheetFormat,
	sheetBounds,
	sketchToPaper,
	withSheetField,
} from '../src/model/sheet';
import { SketchDocument } from '../src/model/sketch';
import { findScale, placeSheet, SHEET_LABELS, sheetParts } from '../src/model/titleBlock';

const sheet: DrawingSheet = {
	format: 'A3',
	landscape: true,
	scale: '1:2',
	standard: 'iso',
	language: 'en',
	x: -100,
	y: -50,
	fields: { title: 'Plate', owner: 'R&D <1>' },
};

function plate(width: number, height: number) {
	const sketch = new SketchDocument();
	const [a, b, c] = [
		[0, 0],
		[width, 0],
		[width, height],
	].map(([x, y]) => sketch.addPoint({ x, y }).id);
	sketch.addLine(a, b);
	sketch.addLine(b, c);
	return sketch;
}

describe('the paper of a drawing', () => {
	it('is enlarged in the sketch, which keeps its real size', () => {
		assert.deepEqual(paperSize(sheet), { width: 420, height: 297 });
		const { min, max } = sheetBounds(sheet);
		assert.deepEqual([min.x, min.y, max.x, max.y], [-100, -50, 740, 544]);
		const corner = sketchToPaper(sheet, { x: -100, y: 544 });
		assert.deepEqual([corner.x, corner.y], [0, 0]);
		const back = paperToSketch(sheet, sketchToPaper(sheet, { x: 12, y: 34 }));
		assert.ok(back.distanceTo({ x: 12, y: 34 }) < 1e-9);
	});

	it('has a title block that its cells cover without gaps or overlaps, on every size', () => {
		for (const format of Object.keys(SHEET_FORMATS) as SheetFormat[]) {
			for (const landscape of [false, true]) {
				const { frame, titleBlock, cells } = sheetParts({ format, landscape, standard: 'iso' });
				assert.ok(titleBlock.x >= frame.x && titleBlock.y >= frame.y, `${format} has room for it`);
				assert.equal(
					cells.reduce((sum, { width, height }) => sum + width * height, 0),
					titleBlock.width * titleBlock.height
				);
				for (const a of cells) {
					assert.ok(a.x >= titleBlock.x && a.x + a.width <= titleBlock.x + titleBlock.width);
					assert.ok(a.y >= titleBlock.y && a.y + a.height <= titleBlock.y + titleBlock.height);
					for (const b of cells) {
						const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
						assert.equal(overlap, a === b, `${a.entry} and ${b.entry}`);
					}
				}
			}
		}
	});

	it('counts zones of 50 mm from the middle of a side', () => {
		assert.deepEqual(zoneBorders(277), [0, 38.5, 88.5, 138.5, 188.5, 238.5, 277]);
		assert.deepEqual(zoneBorders(180), [0, 40, 90, 140, 180]);
	});

	it('gets the largest scale at which the drawing fits, in the middle of the free part', () => {
		const layout = { format: 'A4', landscape: false, standard: 'iso', language: 'en' } as const;
		const box = (width: number, height: number) => () =>
			new AABB({ x: 10, y: 20 }).addPoint({ x: 10 + width, y: 20 + height });
		assert.equal(
			findScale(layout, () => null),
			'1:1'
		);
		assert.equal(findScale(layout, box(100, 60)), '1:1');
		assert.equal(findScale(layout, box(10, 10)), '10:1');
		assert.equal(findScale(layout, box(200, 60)), '1:2');
		const place = placeSheet({ ...layout, scale: '1:1' }, box(100, 60)());
		assert.equal(place.fits, true);
		const middle = sketchToPaper({ ...sheet, ...layout, scale: '1:1', ...place }, { x: 60, y: 50 });
		// Between the frame and the title block, with 5 mm left free.
		assert.deepEqual([middle.x, middle.y], [110, 15 + (297 - 20 - 10 - 48) / 2]);
		assert.equal(placeSheet({ ...layout, scale: '1:1' }, box(500, 60)()).fits, false);
		// Beside the title block there is more height than above it.
		assert.equal(placeSheet({ ...layout, landscape: true, scale: '1:1' }, box(60, 170)()).fits, true);
	});

	it('is read from a file only as far as it makes sense', () => {
		assert.deepEqual(readSheet(JSON.parse(JSON.stringify(sheet))), sheet);
		for (const bad of [
			null,
			'A4',
			{},
			{ ...sheet, format: 'toString' },
			{ ...sheet, scale: '1:0' },
			{ ...sheet, x: null },
		])
			assert.equal(readSheet(bad), null);
		const odd = readSheet({
			...sheet,
			standard: 'gost',
			language: 'xx',
			fields: { title: 5, owner: 'Me', other: 'x' },
		});
		assert.deepEqual(odd, { ...sheet, fields: { owner: 'Me' } });
	});
});

describe('a sheet in a sketch', () => {
	it('is undone, saved and cleared with it', () => {
		const sketch = plate(100, 60);
		sketch.setSheet(sheet);
		sketch.setSheet(withSheetField(sheet, 'title', ' Cover '));
		assert.equal(sketch.sheet!.fields.title, 'Cover');
		sketch.undo();
		assert.equal(sketch.sheet!.fields.title, 'Plate');
		sketch.undo();
		assert.equal(sketch.sheet, null);
		assert.equal('sheet' in sketch.takeSnapshot(), false);
		assert.equal(sketch.lines.size, 2);
		sketch.redo();
		assert.deepEqual(sketch.sheet, sheet);

		const reopened = new SketchDocument();
		assert.equal(reopened.importSVG(sketch.exportSVG()).success, true);
		assert.deepEqual(reopened.sheet, sheet);
		reopened.clear();
		assert.equal(reopened.sheet, null);
	});

	it('loses a field that is emptied', () => {
		assert.deepEqual(withSheetField(sheet, 'title', '  ').fields, { owner: 'R&D <1>' });
	});

	it('is no geometry', () => {
		const sketch = plate(100, 60);
		const before = sketch.getBoundingBox();
		sketch.setSheet(sheet);
		assert.deepEqual(sketch.getBoundingBox(), before);
		assert.equal(sketch.lines.size, 2);
	});
});

describe('a drawing in an SVG', () => {
	it('has the size of the paper, and lines of the same width at any scale', () => {
		const sketch = plate(100, 60);
		for (const [scale, factor] of [
			['1:2', 0.5],
			['1:1', 1],
			['5:1', 5],
		] as const) {
			sketch.setSheet({ ...sheet, scale });
			// The scale and the line width of a sketch without a sheet do not matter.
			const svg = sketch.exportSVG(undefined, 3, { sheet: true, strokeWidth: 0.1 });
			assert.match(svg, /<svg [^>]*width="420mm" height="297mm" viewBox="0 0 420 297">/);
			const [, x, y, k] = svg.match(/<g id="solid" transform="translate\((\S+) (\S+)\) scale\((\S+)\)"/)!.map(Number);
			assert.equal(k, factor);
			const [, x1, y1, width] = svg.match(/<line x1="(\S+)" y1="(\S+)"[^>]*stroke-width="(\S+)"/)!.map(Number);
			assert.ok(Math.abs(width * k - 0.5) < 1e-12);
			const start = sketchToPaper(sketch.sheet!, { x: 0, y: 0 });
			assert.ok(start.distanceTo({ x: x + x1 * k, y: y + y1 * k }) < 1e-9);
			assert.match(svg, /"strokeWidth": 0.1/);
		}
	});

	it('is drawn on the sheet only when asked for', () => {
		const sketch = plate(100, 60);
		const plain = sketch.exportSVG(undefined, 1, { metadata: false });
		assert.equal(sketch.exportSVG(undefined, 1, { metadata: false, sheet: true }), plain, 'there is no sheet');
		sketch.setSheet(sheet);
		assert.equal(sketch.exportSVG(undefined, 1, { metadata: false }), plain);
		assert.match(sketch.exportSVG(undefined, 1, { sheet: true }), /<g id="sheet">/);
	});

	it('keeps texts of the title block as they are, within their cells', () => {
		const markup = sheetMarkup(sheet, '#000');
		assert.ok(markup.includes('>R&amp;D &lt;1&gt;</text>'));
		for (const label of Object.values(SHEET_LABELS.en)) assert.ok(markup.includes(`>${label}</text>`), label);
		assert.ok(markup.includes('>1:2</text>') && markup.includes('>A3</text>'));
		const size = (text: string) => {
			const markup = sheetMarkup(withSheetField(sheet, 'title', text), '#000');
			const element = markup.match(/<text [^>]*>[^<]*/g)!.find(element => element.endsWith(`>${text}`))!;
			return {
				narrowing: Number(element.match(/scale\((\S+) 1\)/)?.[1] ?? 1),
				font: Number(element.match(/font-size="(\S+)"/)![1]),
			};
		};
		assert.deepEqual(size('Plate'), { narrowing: 1, font: 6.983 });
		const long = size('W'.repeat(23));
		assert.ok(long.narrowing > 0.7 && long.narrowing < 1 && long.font === 6.983);
		const longest = size('W'.repeat(80));
		assert.ok(longest.narrowing === 0.7 && longest.font < 6.983);
	});

	it('shows dimensions at the same size at any scale', () => {
		const height = (scale: '1:5' | '2:1', factor: number) => (12 / paperViewport(scale).zoom) * factor * 0.716;
		assert.ok(Math.abs(height('1:5', 0.2) - 3.5) < 1e-9);
		assert.ok(Math.abs(height('2:1', 2) - 3.5) < 1e-9);
	});
});

describe('the sheet under the pointer', () => {
	const viewport = Object.assign(new Viewport(1000, 800), { zoom: 1, panX: 200, panY: 600 });
	const screenAt = (x: number, y: number) => viewport.worldToScreen(paperToSketch(sheet, { x, y }));

	it('is its frame, or a cell of the title block', () => {
		assert.equal(hitSheet(sheet, viewport, screenAt(240, 243))?.cell?.entry, 'material');
		assert.equal(hitSheet(sheet, viewport, screenAt(400, 280))?.cell?.entry, 'sheet');
		assert.deepEqual(hitSheet(sheet, viewport, screenAt(20.5, 100)), {});
		assert.equal(hitSheet(sheet, viewport, screenAt(100, 100)), null);
		assert.equal(hitSheet(sheet, viewport, screenAt(5, 5)), null);
	});

	it('is moved as one step to undo, and only by a real drag', () => {
		const sketch = plate(100, 60);
		sketch.setSheet(sheet);
		sketch.clearHistory();
		const sheetPick = new SheetPick();
		let renders = 0;
		const host = {
			sketch,
			viewport,
			sheetPick,
			activeTool: 'select',
			findSnap: () => null,
			getScreenPos: () => new Vec2(),
			render: () => renders++,
		} as any;
		const press = (at: Vec2) => SelectTool.handleMouseDown(host, {} as MouseEvent, at, null);
		const move = (at: Vec2) => SelectTool.handleDragMouseMove(host, {} as MouseEvent, at, viewport.screenToWorld(at));
		const start = screenAt(240, 243);

		press(start);
		assert.equal(sheetPick.selected, true);
		move(start.clone().add({ x: 1, y: 1 }));
		SelectTool.handleMouseUp(host);
		assert.equal(sketch.canUndo(), false);

		press(start);
		move(start.clone().add({ x: 30, y: 10 }));
		SelectTool.handleMouseUp(host);
		assert.deepEqual([sketch.sheet!.x, sketch.sheet!.y], [-70, -60]);
		sketch.undo();
		assert.deepEqual(sketch.sheet, sheet);

		press(screenAt(100, 100));
		assert.equal(sheetPick.selected, false);
	});
});

it('a sheet can have a scale of its own', () => {
	const read = [' 1:3 ', '1/4', '1 : 2,5', '2.50:1', '0:1', '1:0', '3', '1:-2', '1:9999999', '2000:1', 'auto', null];
	assert.deepEqual(read.map(readScale), ['1:3', '1:4', '1:2.5', '2.5:1', ...Array(8).fill(null)]);
	const sketch = new SketchDocument();
	const layout = { format: 'A3', landscape: true, scale: '1:3', standard: 'iso', language: 'en' } as const;
	sketch.setSheet({ ...layout, x: 0, y: 0, fields: {} });
	const { min, max } = sheetBounds(sketch.sheet!);
	assert.ok(Math.abs(max.x - min.x - 1260) < 1e-6 && Math.abs(max.y - min.y - 891) < 1e-6);
	const opened = new SketchDocument();
	assert.ok(opened.importSVG(sketch.exportSVG()).success);
	assert.deepEqual(opened.sheet, sketch.sheet);
	assert.match(sketch.exportSVG(undefined, 1, { sheet: true, metadata: false }), />1:3</);
	assert.equal(readSheet({ ...sketch.sheet, scale: '1/3' }), null);
	// Auto and the scale of a new detail stay standard.
	assert.ok(isStandardScale(findScale(layout, () => new AABB({ x: 0, y: 0 }).addPoint({ x: 1000, y: 500 }))));
	assert.equal(usualDetailScale({ scale: '1:3' }), '1:1');
});

it('the title is in the middle of its cell, and texts side by side stand on one line', () => {
	const { cells } = sheetParts(sheet);
	const cellOf = (entry: string) => cells.find(cell => cell.entry === entry)!;
	const fields = { title: 'Plate', owner: 'Me', number: 'N-1', revision: 'R', date: '2026', sheet: '1/2' };
	const textOf = (value: string, more = {}) =>
		drawSheet({ ...sheet, fields: { ...fields, ...more } }).texts.find(({ text }) => text === value)!;
	const middle = cellOf('title').y + cellOf('title').height / 2;
	const long = 'A very long title '.repeat(12).trim();
	for (const text of [textOf('Plate'), textOf(long, { title: long })])
		assert.ok(Math.abs(text.y - text.height / 2 - middle) < 1e-9);
	assert.equal(new Set(['Me', 'N-1', 'R', '2026', '1/2'].map(value => textOf(value).y)).size, 1);
	for (const { entry, y, height } of cells) {
		const text = textOf(entry, { [entry]: entry });
		if (!text) continue;
		assert.ok(text.y <= y + height - 1.3, `${entry} is clear of the line below`);
		assert.ok(text.y - text.height >= y + 2.8 + 1.3, `${entry} is clear of its label`);
	}
});

it('the marks of the middle stay out of the title block', () => {
	const inner = (format: SheetFormat, landscape: boolean) => {
		const layout = { ...sheet, format, landscape };
		const { frame } = sheetParts(layout);
		const [x, bottom] = [frame.x + frame.width / 2, frame.y + frame.height];
		const marks = drawSheet(layout).lines.flatMap(({ width, paths }) => (width === 0.7 ? paths : []));
		const mark = marks.find(({ points }) => points.length === 2 && points[0].y > bottom && points[0].x === x)!;
		return bottom - mark.points[1].y;
	};
	assert.deepEqual([inner('A4', true), inner('A4', false), inner('A3', true), inner('A3', false)], [0, 0, 5, 0]);
});
