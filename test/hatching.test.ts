import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrangeDimensions, labelPlace } from '../src/automation/dimensionLayout';
import { aroundLabels } from '../src/canvas/hatchDrawing';
import { addNote, createDatum } from '../src/model/notes';
import { findSketchRegions, regionsContainingPoint } from '../src/math/regions';
import { Vec2 } from '../src/math/vector';
import { HATCH_STYLE, hatchedRegions, hatchLines, type HatchStyle, readHatches, setHatch } from '../src/model/hatching';
import { SketchDocument } from '../src/model/sketch';

const near = (actual: number, expected: number, tolerance = 1e-6) =>
	assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

/** A 100 × 60 plate with a hole of radius 10 in the middle. */
function plate() {
	const sketch = new SketchDocument();
	const corners = [
		[0, 0],
		[100, 0],
		[100, 60],
		[0, 60],
	].map(([x, y]) => sketch.addPoint(new Vec2(x, y)));
	const lines = corners.map((corner, i) => sketch.addLine(corner.id, corners[(i + 1) % 4].id));
	const center = sketch.addPoint(new Vec2(50, 30));
	const hole = sketch.addCircle(center.id, 10);
	return { sketch, corners, lines, center, hole };
}
const regionAt = (sketch: SketchDocument, x: number, y: number, regions = findSketchRegions(sketch)) =>
	regions[regionsContainingPoint(new Vec2(x, y), regions).indexOf(true)];
const hatch = (sketch: SketchDocument, x: number, y: number, style: HatchStyle | null = { angle: 45, spacing: 3 }) => {
	const regions = findSketchRegions(sketch);
	setHatch(sketch, regionAt(sketch, x, y, regions), regions, style);
};
const hatched = (sketch: SketchDocument) => hatchedRegions(sketch, findSketchRegions(sketch));

test('lines cross a region at their angle and leave its holes out', () => {
	const { sketch } = plate();
	const region = regionAt(sketch, 5, 5);
	const level = hatchLines(region, 0, 10);
	// The edges at 0 and 60 are not both counted, and the line at 30 goes around the hole.
	const at30 = level.filter(([a]) => Math.abs(a.y - 30) < 1e-9);
	assert.deepEqual(
		at30.map(line => line.map(({ x }) => Math.round(x))),
		[
			[0, 40],
			[60, 100],
		]
	);
	assert.equal(level.filter(([a]) => Math.abs(a.y - 10) < 1e-9).length, 1);
	const slanted = hatchLines(region, 45, 5);
	for (const [a, b] of slanted) near(b.y - a.y, b.x - a.x);
	const drawn = slanted.reduce((sum, [a, b]) => sum + a.distanceTo(b), 0);
	near(drawn * 5, 6000 - Math.PI * 100, 60);
	assert.ok(hatchLines(region, 45, 0.0001).length < 20_000, 'there is an end to the lines');
});

test('a hatch is one step to undo, and is saved with the sketch', () => {
	const { sketch } = plate();
	hatch(sketch, 5, 5);
	assert.equal(hatched(sketch).length, 1);
	hatch(sketch, 5, 5, { angle: 135, spacing: 2 });
	assert.deepEqual(
		sketch.hatches.map(({ angle, spacing }) => [angle, spacing]),
		[[135, 2]]
	);

	const opened = new SketchDocument();
	assert.ok(opened.importSVG(sketch.exportSVG()).success);
	assert.deepEqual(opened.hatches, sketch.hatches);

	sketch.undo();
	assert.equal(sketch.hatches[0].angle, 45);
	sketch.undo();
	assert.equal(sketch.hatches.length, 0);
	sketch.redo();
	assert.equal(hatched(sketch).length, 1);
	hatch(sketch, 5, 5, null);
	assert.equal(sketch.hatches.length, 0);
	assert.deepEqual(
		readHatches([{ curveIds: [1], place: { x: 0, y: 0 }, angle: 1, spacing: 1 }, null, { angle: 3 }]),
		[]
	);
});

test('a hatch follows its region when curves move, are replaced or are gone', () => {
	const { sketch, corners, lines } = plate();
	hatch(sketch, 5, 5);
	sketch.pushHistory();
	for (const corner of corners) corner.x += 500;
	assert.equal(hatched(sketch).length, 1, 'the same curves are found anywhere');

	// Another curve takes the place of a side, after the region has moved away from where it was hatched.
	sketch.pushHistory();
	sketch.lines.delete(lines[0].id);
	const middle = sketch.addPoint(new Vec2(550, -5));
	sketch.addLine(corners[0].id, middle.id);
	sketch.addLine(middle.id, corners[1].id);
	const [found] = hatched(sketch);
	assert.ok(found, 'the place inside it has moved along');
	near(found.region.area, 6000 + 250, 1);

	sketch.pushHistory();
	assert.equal(sketch.hatches[0].curveIds.length, 5);
	const kept = sketch.hatches;
	sketch.lines.clear();
	assert.equal(hatched(sketch).length, 0);
	sketch.pushHistory();
	assert.equal(sketch.hatches.length, 0, 'nothing is left of its region');
	assert.equal(kept.length, 1);
});

test('hatching is exported, on paper with the spacing of the paper', () => {
	const { sketch } = plate();
	hatch(sketch, 5, 5, { angle: 0, spacing: 5 });
	const rows = (svg: string) => {
		const d = /<g id="hatching"[^>]*>\s*<path d="([^"]*)"/.exec(svg)![1];
		return new Set([...d.matchAll(/M\S+ (\S+)L/g)].map(([, y]) => y)).size;
	};
	assert.equal(rows(sketch.exportSVG()), 12);
	assert.doesNotMatch(sketch.exportSVG(undefined, 1, { engineeringLines: false, metadata: false }), /hatching/);
	const dxf = sketch.exportDXF().content.split('\r\n');
	const start = dxf.indexOf('HATCH');
	assert.ok(start > 0);
	assert.ok(dxf.slice(start, start + 20).includes('hatching'));
	sketch.setSheet({
		format: 'A4',
		landscape: false,
		scale: '1:2',
		standard: 'iso',
		language: 'en',
		x: -50,
		y: -200,
		fields: {},
	});
	assert.equal(rows(sketch.exportSVG(undefined, 1, { sheet: true })), 6);
	const read = new SketchDocument();
	const result = read.importDXF(sketch.exportDXF().content);
	assert.deepEqual(result.skipped, { HATCH: 1 });
	assert.equal(read.lines.size, 4);
});

test('hatching leaves out the texts of dimensions, and symbols go outside of it', () => {
	const label = { center: new Vec2(5, 0), angle: 0, size: new Vec2(4, 2) };
	const lines = aroundLabels(
		[
			[new Vec2(0, 0), new Vec2(10, 0)],
			[new Vec2(0, 3), new Vec2(10, 3)],
			[new Vec2(4, 0), new Vec2(6, 0)],
		],
		[label]
	);
	assert.deepEqual(
		lines.map(line => line.map(({ x, y }) => [x, y])),
		[
			[
				[0, 0],
				[3, 0],
			],
			[
				[7, 0],
				[10, 0],
			],
			[
				[0, 3],
				[10, 3],
			],
		]
	);

	const sketch = new SketchDocument();
	const corners = [
		[0, 0],
		[120, 0],
		[120, 70],
		[0, 70],
	].map(([x, y]) => sketch.addPoint(new Vec2(x, y)));
	const sides = corners.map((corner, i) => sketch.addLine(corner.id, corners[(i + 1) % 4].id).id);
	const [region] = findSketchRegions(sketch);
	setHatch(sketch, region, [region], HATCH_STYLE);
	const datum = addNote(sketch, createDatum(sketch, sides[0], 'A', { at: new Vec2(60, 20) }, 'n1'))!;
	arrangeDimensions(sketch);
	assert.ok(labelPlace(sketch, datum)!.y < 0);
});
