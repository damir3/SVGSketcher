import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadFontAsync } from '../src/canvas/fonts';
import { clampCubic, nurbsToBezier } from '../src/math/nurbs';
import { getSplinePointAtParam } from '../src/math/spline';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { describeDxfImport } from '../src/ui/dxfImportNotes';

const near = (actual: number, expected: number, tolerance = 1e-6) =>
	assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const nearPoint = (actual: { x: number; y: number } | undefined, x: number, y: number, tolerance = 1e-6) => {
	assert.ok(actual);
	near(actual.x, x, tolerance);
	near(actual.y, y, tolerance);
};

/** Builds a DXF from group codes and values in turn. */
function dxf(
	entities: Array<string | number>,
	options: { units?: number; blocks?: Array<string | number>; layers?: Array<string | number> } = {}
): string {
	const section = (name: string, tags: Array<string | number>) => [0, 'SECTION', 2, name, ...tags, 0, 'ENDSEC'];
	return [
		...section('HEADER', options.units === undefined ? [] : [9, '$INSUNITS', 70, options.units]),
		...section('TABLES', options.layers ?? []),
		...section('BLOCKS', options.blocks ?? []),
		...section('ENTITIES', entities),
		0,
		'EOF',
	].join('\n');
}

function load(content: string): SketchDocument {
	const sketch = new SketchDocument();
	const result = sketch.importDXF(content);
	assert.equal(result.error, undefined);
	assert.ok(result.success);
	return sketch;
}

const only = <T>(map: Map<string, T>): T => {
	assert.equal(map.size, 1);
	return [...map.values()][0];
};
const point = (sketch: SketchDocument, id: string) => sketch.points.get(id)!;

function roundTrip(
	build: (sketch: SketchDocument, add: (x: number, y: number) => string) => void,
	units?: 'mm' | 'in'
) {
	const sketch = new SketchDocument();
	build(sketch, (x, y) => sketch.addPoint(new Vec2(x, y)).id);
	return load(sketch.exportDXF({ units, construction: true }).content);
}

test('DXF keeps a chain of lines connected and its line types', () => {
	const sketch = roundTrip((s, p) => {
		const [a, b, c] = [p(0, 0), p(10, 0), p(10, 5)];
		s.addLine(a, b);
		s.addLine(b, c);
		s.addLine(c, a, 'hidden');
		s.addLine(p(0, 20), p(5, 20), 'cutting_plane');
		s.addLine(p(0, 30), p(5, 30), 'construction');
		s.addCircle(p(50, 50), 3, 'centerline');
		s.addCircle(p(60, 50), 3, 'phantom');
	});
	assert.deepEqual(
		[...sketch.lines.values()].map(line => line.lineType),
		['solid', 'solid', 'hidden', 'cutting_plane', 'construction']
	);
	assert.deepEqual(
		[...sketch.circles.values()].map(circle => circle.lineType),
		['centerline', 'phantom']
	);
	const [first, second, third] = [...sketch.lines.values()];
	assert.equal(first.p2Id, second.p1Id);
	assert.equal(second.p2Id, third.p1Id);
	assert.equal(third.p2Id, first.p1Id);
});

test('DXF keeps the sweep of clockwise and counterclockwise arcs', () => {
	for (const clockwise of [false, true]) {
		const sketch = roundTrip((s, p) => s.addArc(p(1, 2), p(6, 2), p(1, 7), 5, clockwise));
		const arc = only(sketch.arcs);
		near(arc.radius, 5);
		assert.equal(!!arc.clockwise, false);
		nearPoint(point(sketch, arc.startPointId), ...(clockwise ? ([1, 7] as const) : ([6, 2] as const)));
		nearPoint(point(sketch, arc.endPointId), ...(clockwise ? ([6, 2] as const) : ([1, 7] as const)));
	}
});

test('DXF keeps ellipses whose second axis is longer and elliptical arcs', () => {
	const sketch = roundTrip((s, p) => {
		s.addEllipse(p(0, 0), p(3, 0), p(0, 8));
		s.addEllipticalArc(p(30, 0), p(40, 0), p(30, 5), p(40, 0), p(30, 5), true);
	});
	const ellipse = only(sketch.ellipses);
	near(Math.abs(point(sketch, ellipse.majorAxisPointId).y), 8);
	near(Math.abs(point(sketch, ellipse.minorAxisPointId).x), 3);
	const arc = only(sketch.ellipticalArcs);
	assert.equal(!!arc.clockwise, false);
	nearPoint(point(sketch, arc.startPointId), 30, 5);
	nearPoint(point(sketch, arc.endPointId), 40, 0);
});

test('DXF keeps the shape of fit and control splines', () => {
	const shapes: Array<(s: SketchDocument, p: (x: number, y: number) => string) => void> = [
		(s, p) => s.addFitSpline([p(0, 0), p(5, 8), p(12, 0), p(20, 5)]),
		(s, p) => s.addFitSpline([p(0, 0), p(5, 8), p(12, 0)], undefined, false, undefined, true),
		(s, p) => s.addControlSpline([p(0, 0), p(3, 10), p(8, 10), p(12, -2), p(20, 5), p(25, 0)]),
		(s, p) =>
			s.addControlSpline(
				[p(0, 0), p(3, 10), p(8, 10), p(12, -2), p(20, 5)],
				false,
				undefined,
				false,
				[0, 0, 0, 0, 0.2, 1, 1, 1, 1]
			),
		(s, p) => s.addControlSpline([p(0, 0), p(3, 10), p(8, 0)]),
	];
	for (const shape of shapes) {
		const source = new SketchDocument();
		shape(source, (x, y) => source.addPoint(new Vec2(x, y)).id);
		const result = load(source.exportDXF().content);
		const before = only(source.splines);
		const after = only(result.splines);
		assert.equal(!!after.isClosed, !!before.isClosed);
		const [a, b] = [before.toGeoCurve(source)!, after.toGeoCurve(result)!];
		assert.equal(a.bezierSegments.length, b.bezierSegments.length);
		a.bezierSegments.forEach((segment, i) =>
			segment.forEach((p, j) => nearPoint(b.bezierSegments[i][j], p.x, p.y, 1e-5))
		);
	}
});

/** The numbers with a group code in the only SPLINE of a DXF. */
function splineNumbers(content: string, code: number): number[] {
	const lines = content.split(/\r?\n/);
	const start = lines.indexOf('SPLINE');
	assert.ok(start > 0);
	assert.equal(lines.indexOf('SPLINE', start + 1), -1);
	const numbers: number[] = [];
	for (let i = start + 1; lines[i] !== '0'; i += 2) if (Number(lines[i]) === code) numbers.push(Number(lines[i + 1]));
	return numbers;
}

const splineRecord = (flags: number, points: number[][], knots: number[]) => [
	...[0, 'SPLINE', 70, flags, 71, 3, 72, knots.length, 73, points.length],
	...knots.flatMap(knot => [40, knot]),
	...points.flatMap(([x, y]) => [10, x, 20, y]),
];

const controlPoints = (sketch: SketchDocument) =>
	only(sketch.splines).pointIds.map(id => [point(sketch, id).x, point(sketch, id).y]);

const LOOP = [
	[0, 0],
	[10, 30],
	[40, 25],
	[45, -5],
	[20, -20],
	[0, 0],
];

test('DXF keeps control splines open or closed, with their knots and control points', () => {
	const uneven = [0, 0, 0, 0, 1 / 3, 0.1 + 0.6, 1, 1, 1, 1];
	const open = [...LOOP.slice(0, -1), [-30, -10]];
	const cases: Array<{ points: number[][]; closed: boolean; knots?: number[] }> = [
		{ points: open, closed: false },
		{ points: open, closed: false, knots: uneven },
		// The ends of an open spline may meet.
		{ points: LOOP, closed: false, knots: uneven },
		{ points: LOOP, closed: true },
		{ points: LOOP, closed: true, knots: uneven },
		{ points: LOOP, closed: true, knots: [-2, -2, -2, -2, 1.5, 1.5, 7, 7, 7, 7] },
		{ points: [LOOP[0], LOOP[1], LOOP[3], LOOP[0]], closed: true, knots: [0, 0, 0, 0, 5, 5, 5, 5] },
	];
	for (const { points, closed, knots } of cases) {
		const source = new SketchDocument();
		const meets = points[0].join() === points.at(-1)!.join();
		const ids = (meets ? points.slice(0, -1) : points).map(([x, y]) => source.addPoint(new Vec2(x, y)).id);
		if (meets) ids.push(ids[0]);
		const before = source.addControlSpline(ids, false, undefined, closed, knots);
		assert.equal(before.isClosed, closed);

		const { content } = source.exportDXF();
		assert.deepEqual(splineNumbers(content, 70), [closed ? 9 : 8]);
		const result = load(content);
		const after = only(result.splines);
		assert.equal(after.splineType, 'control');
		assert.equal(after.isClosed, closed);
		assert.equal(after.pointIds[0] === after.pointIds.at(-1), meets);
		assert.deepEqual(after.knots, knots ?? [0, 0, 0, 0, 1, 2, 3, 3, 3, 3]);
		assert.deepEqual(controlPoints(result), points);
		assert.equal(result.exportDXF().content, content);
	}
});

test('DXF keeps a control spline open if its ends differ, whatever its closed flag says', () => {
	const knots = [0, 0, 0, 0, 1, 1, 1, 1];
	const sketch = load(dxf(splineRecord(9, LOOP.slice(0, 4), knots)));
	assert.equal(only(sketch.splines).isClosed, false);
	assert.deepEqual(only(sketch.splines).knots, knots);
	assert.deepEqual(controlPoints(sketch), LOOP.slice(0, 4));
});

test('DXF keeps periodic splines closed, with their shape and the knots of their period', () => {
	const ring = LOOP.slice(0, -1);
	const wrapped = [...ring, ...ring.slice(0, 3)];
	const uniform = Array.from({ length: wrapped.length + 4 }, (_, i) => i - 3);
	// The gaps between the knots repeat with the period as well.
	const gaps = [1, 0.5, 2, 0.75, 1.25];
	const uneven = [0];
	for (let i = 0; i < wrapped.length + 3; i++) uneven.push(uneven[i] + gaps[i % gaps.length]);
	for (const flags of [11, 2, 1]) {
		for (const knots of [uniform, uneven]) {
			const imported = load(dxf(splineRecord(flags, wrapped, knots)));
			const result = load(imported.exportDXF().content);
			const exact = nurbsToBezier({ degree: 3, points: wrapped.map(([x, y]) => ({ x, y })), knots }, 1e-3);
			const [from, to] = [knots[3], knots[wrapped.length]];
			const inner = knots.slice(4, wrapped.length);
			for (const sketch of [imported, result]) {
				const spline = only(sketch.splines);
				assert.equal(spline.splineType, 'control');
				assert.equal(spline.isClosed, true);
				assert.deepEqual(spline.knots, [from, from, from, from, ...inner, to, to, to, to]);
				const { bezierSegments } = spline.toGeoCurve(sketch)!;
				assert.equal(bezierSegments.length, exact.length);
				exact.forEach((segment, i) => segment.forEach((p, j) => nearPoint(bezierSegments[i][j], p.x, p.y, 1e-9)));
			}
		}
	}
});

test('clamping a cubic spline changes only what its ends need', () => {
	const points = [...LOOP, [-20, 10], [-30, 40]].map(([x, y]) => ({ x, y }));
	const curve = (points: readonly { x: number; y: number }[], knots: number[]) =>
		nurbsToBezier({ degree: 3, points, knots }, 1e-3).flat();
	for (const knots of [
		[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
		[0, 0, 0, 0, 1, 2, 2, 3, 4, 4, 4, 4],
		// Only one end needs it, or an end knot is repeated already.
		[0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8],
		[0, 1, 2, 2, 3, 4, 5, 6, 7, 7, 8, 9],
		[0, 2, 2, 2, 3, 4, 5, 6, 7, 7, 7, 9],
	]) {
		const clamped = clampCubic(points, knots)!;
		assert.equal(clamped.knots.length, clamped.points.length + 4);
		const [before, after] = [curve(points, knots), curve(clamped.points, clamped.knots)];
		assert.equal(after.length, before.length);
		before.forEach((p, i) => nearPoint(after[i], p.x, p.y, 1e-9));
		assert.deepEqual(clamped.points.slice(3, 5).map(p => [p.x, p.y]), LOOP.slice(3, 5));
	}
	assert.equal(clampCubic(points, [0, 1]), null);
	assert.equal(clampCubic(points.slice(0, 4), [0, 1, 2, 3, 3, 4, 5, 6]), null);
	assert.equal(clampCubic(points.slice(0, 4), [0, 0, 0, 0, 1, 1, 1, NaN]), null);
});

test('DXF export converts units and the import converts them back', () => {
	const source = new SketchDocument();
	source.addLine(source.addPoint(new Vec2(0, 0)).id, source.addPoint(new Vec2(25.4, 0)).id);
	const { content } = source.exportDXF({ units: 'in' });
	assert.match(content, /\$INSUNITS\r\n70\r\n1\r\n/);
	assert.match(content, /\r\n11\r\n1\.0\r\n/);
	const sketch = load(content);
	nearPoint(point(sketch, only(sketch.lines).p2Id), 25.4, 0);
});

test('DXF export leaves out construction geometry unless asked, and spline handles always', () => {
	const sketch = new SketchDocument();
	const p = (x: number, y: number) => sketch.addPoint(new Vec2(x, y)).id;
	sketch.addLine(p(0, 0), p(1, 0), 'construction');
	sketch.addLine(p(0, 1), p(1, 1), 'hidden');
	sketch.addFitSpline([p(0, 5), p(5, 8), p(9, 5)]);
	p(100, 100);
	const count = (content: string, type: string) => content.split(`\r\n0\r\n${type}\r\n`).length - 1;
	const plain = sketch.exportDXF().content;
	assert.equal(count(plain, 'LINE'), 1);
	assert.equal(count(plain, 'SPLINE'), 1);
	assert.equal(count(plain, 'POINT'), 1);
	assert.equal(count(sketch.exportDXF({ engineeringLines: false }).content, 'LINE'), 0);
	assert.equal(count(sketch.exportDXF({ construction: true }).content, 'LINE'), 2);
});

test('DXF export of the chainring sample keeps every visible curve', () => {
	const source = new SketchDocument();
	assert.ok(source.importSVG(readFileSync(new URL('../samples/chainring.svg', import.meta.url), 'utf8')).success);
	const result = load(source.exportDXF({ construction: true }).content);
	const lines = [...source.lines.values()].filter(line => line.lineType !== 'spline_handle');
	assert.equal(result.lines.size, lines.length);
	assert.equal(result.circles.size, source.circles.size);
	assert.equal(result.arcs.size, source.arcs.size);
});

test('DXF import reads polyline bulges and closes polylines', () => {
	const sketch = load(
		dxf([0, 'LWPOLYLINE', 90, 4, 70, 1, 10, 0, 20, 0, 10, 10, 20, 0, 42, 1, 10, 10, 20, 4, 10, 0, 20, 4, 42, -1])
	);
	assert.equal(sketch.lines.size, 2);
	const [right, left] = [...sketch.arcs.values()];
	nearPoint(point(sketch, right.centerId), 10, 2);
	near(right.radius, 2);
	assert.equal(!!right.clockwise, false);
	nearPoint(point(sketch, left.centerId), 0, 2);
	assert.equal(!!left.clockwise, true);
	assert.equal(left.endPointId, [...sketch.lines.values()][0].p1Id);
});

test('DXF import reads old polylines without the frame of their smoothing', () => {
	const vertex = (x: number, y: number, flags: number) => [0, 'VERTEX', 8, '0', 10, x, 20, y, 70, flags];
	const sketch = load(
		dxf([0, 'POLYLINE', 66, 1, 70, 4, ...vertex(0, 0, 8), ...vertex(5, 50, 16), ...vertex(9, 0, 8), 0, 'SEQEND'])
	);
	const line = only(sketch.lines);
	nearPoint(point(sketch, line.p1Id), 0, 0);
	nearPoint(point(sketch, line.p2Id), 9, 0);
});

test('DXF import mirrors entities drawn from below', () => {
	const sketch = load(dxf([0, 'ARC', 10, 5, 20, 5, 40, 2, 50, 0, 51, 90, 210, 0, 220, 0, 230, -1]));
	const arc = only(sketch.arcs);
	nearPoint(point(sketch, arc.centerId), -5, 5);
	nearPoint(point(sketch, arc.startPointId), -7, 5);
	nearPoint(point(sketch, arc.endPointId), -5, 7);
	assert.equal(!!arc.clockwise, true);
});

test('DXF import places, scales and nests blocks', () => {
	const blocks = [
		...[0, 'BLOCK', 2, 'Hole', 10, 1, 20, 0, 0, 'CIRCLE', 8, '0', 10, 1, 20, 0, 40, 2, 0, 'ENDBLK'],
		...[0, 'BLOCK', 2, 'PAIR', 10, 0, 20, 0, 0, 'INSERT', 2, 'HOLE', 10, 5, 20, 0, 41, 2, 42, 2, 0, 'ENDBLK'],
		...[0, 'BLOCK', 2, 'LOOP', 10, 0, 20, 0, 0, 'INSERT', 2, 'LOOP', 0, 'ENDBLK'],
	];
	const nested = load(dxf([0, 'INSERT', 2, 'pair', 10, 10, 20, 10, 50, 90], { blocks }));
	const circle = only(nested.circles);
	nearPoint(point(nested, circle.centerId), 10, 15);
	near(circle.radius, 4);

	const uneven = load(dxf([0, 'INSERT', 2, 'HOLE', 10, 0, 20, 0, 41, 1, 42, 3], { blocks }));
	const ellipse = only(uneven.ellipses);
	near(Math.abs(point(uneven, ellipse.majorAxisPointId).y), 6);

	const grid = load(dxf([0, 'INSERT', 2, 'HOLE', 70, 3, 71, 2, 44, 10, 45, 20], { blocks }));
	assert.equal(grid.circles.size, 6);

	const loop = new SketchDocument().importDXF(dxf([0, 'INSERT', 2, 'LOOP'], { blocks }));
	assert.equal(loop.success, false);
});

test('DXF import leaves out hidden layers and reports what it does not support', () => {
	const layers = [
		0,
		'LAYER',
		2,
		'off',
		70,
		0,
		62,
		-7,
		6,
		'Continuous',
		0,
		'LAYER',
		2,
		'axes',
		70,
		0,
		62,
		1,
		6,
		'CENTER2',
	];
	const line = (layer: string) => [0, 'LINE', 8, layer, 10, 0, 20, 0, 11, 5, 21, 0];
	const sketch = new SketchDocument();
	const result = sketch.importDXF(
		dxf([...line('AXES'), ...line('Off'), 0, 'HATCH', 8, '0', 0, 'TEXT', 8, '0', 0, 'TEXT', 8, '0'], { layers })
	);
	assert.ok(result.success);
	assert.equal(only(sketch.lines).lineType, 'centerline');
	assert.equal(result.hidden, 1);
	assert.deepEqual(result.skipped, { HATCH: 1, TEXT: 2 });
	assert.equal(result.assumedMillimeters, true);
});

test('DXF import joins ends that differ by rounding only', () => {
	const sketch = load(dxf([0, 'LINE', 10, 0, 20, 0, 11, 5, 21, 0, 0, 'LINE', 10, 5.00004, 20, 0, 11, 5, 21, 5]));
	assert.equal(sketch.points.size, 3);
});

test('a failed DXF import keeps the sketch, and Undo reverts a successful one', () => {
	const sketch = new SketchDocument();
	sketch.addPoint(new Vec2(1, 1));
	for (const content of [
		'',
		'hello\nworld',
		'AutoCAD Binary DXF\r\n',
		dxf([]),
		dxf([0, 'LINE', 10, 'x', 20, 0, 11, 1, 21, 1]),
	]) {
		const result = sketch.importDXF(content);
		assert.equal(result.success, false);
		assert.ok(result.error);
		assert.equal(sketch.points.size, 1);
	}
	assert.ok(sketch.importDXF(dxf([0, 'CIRCLE', 10, 0, 20, 0, 40, 1])).success);
	assert.equal(sketch.circles.size, 1);
	sketch.undo();
	assert.equal(sketch.circles.size, 0);
	assert.equal(sketch.points.size, 1);
});

test('DXF import opens a drawing with thousands of curves without solving after each', () => {
	const entities = Array.from({ length: 3000 }, (_, i) => {
		const [x, y] = [(i % 100) * 10, Math.floor(i / 100) * 10];
		return i % 2 ? [0, 'LINE', 10, x, 20, y, 11, x + 7, 21, y + 3] : [0, 'ARC', 10, x, 20, y, 40, 3, 50, 10, 51, 200];
	}).flat();
	const start = performance.now();
	const sketch = load(dxf(entities));
	assert.equal(sketch.lines.size + sketch.arcs.size, 3000);
	// One solve for each curve takes minutes.
	assert.ok(performance.now() - start < 15_000);
});

test('NURBS conversion is exact for cubics and close for weighted curves', () => {
	const w = Math.SQRT1_2;
	const quarter = nurbsToBezier(
		{
			degree: 2,
			points: [
				{ x: 10, y: 0 },
				{ x: 10, y: 10 },
				{ x: 0, y: 10 },
			],
			knots: [0, 0, 0, 1, 1, 1],
			weights: [1, w, 1],
		},
		1e-3
	);
	for (let i = 0; i <= 40; i++) near(getSplinePointAtParam(quarter, i / 40).length(), 10, 1.1e-3);
	assert.ok(quarter.length <= 4);

	// A periodic spline has no repeated knots at its ends.
	const square = [
		[0, 0],
		[6, 0],
		[6, 6],
		[0, 6],
	].map(([x, y]) => ({ x, y }));
	const periodic = nurbsToBezier(
		{ degree: 3, points: [...square, ...square.slice(0, 3)], knots: Array.from({ length: 11 }, (_, i) => i) },
		1e-3
	);
	assert.equal(periodic.length, 4);
	nearPoint(periodic[0][0], 5, 1);
	nearPoint(periodic[0][1], 6, 2);
	nearPoint(periodic[0][2], 6, 4);
	nearPoint(periodic[3][3], 5, 1);

	assert.throws(() => nurbsToBezier({ degree: 3, points: square, knots: [0, 1] }, 1e-3));
});

test('DXF export writes text as closed outlines on the text layer without its frame', async () => {
	await loadFontAsync('Arial');
	const sketch = new SketchDocument();
	const corners = [
		[-50, 20],
		[50, 20],
		[50, -20],
		[-50, -20],
	].map(([x, y]) => sketch.addPoint(new Vec2(x, y)).id);
	const lines = corners.map((id, i) => sketch.addLine(id, corners[(i + 1) % 4], 'construction').id);
	sketch.addText({
		mode: 'text',
		text: 'LO',
		fontFamily: 'Arial',
		bold: false,
		italic: false,
		height: 12,
		characterSpacing: 0,
		placement: 'above',
		fitToPath: false,
		flipHorizontal: false,
		flipVertical: false,
		alignment: 'center',
		rectanglePointIds: corners,
		rectangleLineIds: lines,
	});
	const { content, skippedTexts } = sketch.exportDXF({ construction: true });
	assert.equal(skippedTexts, 0);
	const result = load(content);
	// The letter L has six sides, and the frame is not there.
	assert.equal(result.lines.size - [...result.lines.values()].filter(line => line.isSplineHandle).length, 6);
	assert.ok([...result.splines.values()].every(spline => !spline.isConstruction));
	assert.ok(result.splines.size >= 2);
	assert.equal(sketch.points.size, 4);
});

test('the DXF import message names what was left out', () => {
	assert.deepEqual(describeDxfImport({ success: true, skipped: {}, hidden: 0 }), []);
	assert.deepEqual(
		describeDxfImport({ success: true, assumedMillimeters: true, skipped: { TEXT: 2, HATCH: 1 }, hidden: 3 }),
		['No units in the file, read as millimeters.', 'Skipped: 2 TEXT, 1 HATCH, 3 on hidden layers.']
	);
});
