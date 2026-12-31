import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paperViewport } from '../src/canvas/sheetDrawing';
import { readShapes, type ShapeElement } from '../src/canvas/svgShapes';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import type { DrawnShapes } from '../src/model/drawnShapes';
import { type DrawingSheet, paperSize } from '../src/model/sheet';
import { SketchDocument } from '../src/model/sketch';

const near = (actual: number, expected: number, tolerance = 1e-6) =>
	assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const nearPoint = (actual: { x: number; y: number }, x: number, y: number, tolerance = 1e-6) => {
	near(actual.x, x, tolerance);
	near(actual.y, y, tolerance);
};

const element = (
	tagName: string,
	attributes: Record<string, string | number> = {},
	inside: ShapeElement[] | string = []
) =>
	({
		tagName,
		children: typeof inside === 'string' ? [] : inside,
		textContent: typeof inside === 'string' ? inside : '',
		getAttribute: name => (name in attributes ? String(attributes[name]) : null),
	}) satisfies ShapeElement as ShapeElement;

type Entity = { type: string; tags: [number, string][] };
function entities(content: string): Entity[] {
	const lines = content.split('\r\n');
	const all: Entity[] = [];
	for (let i = 0; i + 1 < lines.length; i += 2) {
		if (lines[i] === '0') all.push({ type: lines[i + 1], tags: [] });
		else all.at(-1)?.tags.push([Number(lines[i]), lines[i + 1]]);
	}
	return all;
}
const value = ({ tags }: Entity, code: number) => tags.find(([c]) => c === code)?.[1];
const numbers = ({ tags }: Entity, code: number) => tags.filter(([c]) => c === code).map(([, v]) => Number(v));

const sheet: DrawingSheet = {
	format: 'A3',
	landscape: true,
	scale: '1:2',
	standard: 'iso',
	language: 'en',
	x: -100,
	y: -50,
	fields: { title: 'Plate Ø20 100%% ^' },
};
function plate() {
	const sketch = new SketchDocument();
	const [a, b] = [new Vec2(0, 0), new Vec2(100, 0)].map(p => sketch.addPoint(p));
	sketch.addLine(a.id, b.id);
	sketch.setSheet(sheet);
	return sketch;
}

test('a DXF has the sheet enlarged around the drawing, when it is asked for', () => {
	const sketch = plate();
	assert.ok(!entities(sketch.exportDXF().content).some(entity => value(entity, 8) === 'sheet'));

	const all = entities(sketch.exportDXF({ sheet: true }).content);
	const [line] = all.filter(({ type }) => type === 'LINE');
	assert.deepEqual([numbers(line, 10), numbers(line, 11)], [[0], [100]], 'the geometry keeps its size');
	const drawn = all.filter(entity => value(entity, 8) === 'sheet');
	assert.deepEqual([...new Set(drawn.map(({ type }) => type))].sort(), ['LWPOLYLINE', 'TEXT']);

	const { width, height } = paperSize(sheet);
	const x = drawn.flatMap(entity => numbers(entity, 10));
	const y = drawn.flatMap(entity => numbers(entity, 20));
	assert.ok(Math.min(...x) > sheet.x && Math.max(...x) < sheet.x + 2 * width);
	assert.ok(Math.min(...y) > sheet.y && Math.max(...y) < sheet.y + 2 * height);
	const frame = drawn.find(entity => value(entity, 370) === '70' && value(entity, 90) === '4')!;
	near(Math.max(...numbers(frame, 10)) - Math.min(...numbers(frame, 10)), 2 * 390);

	const title = drawn.find(entity => value(entity, 1)?.startsWith('Plate'))!;
	assert.equal(value(title, 1), 'Plate \\U+00D820 100\\U+0025\\U+0025 ^ ');
	const scale = all.filter(({ type }) => type === 'TEXT').map(entity => value(entity, 1));
	assert.ok(scale.includes('1:2'));

	const handles = all
		.flatMap(entity => (entity.type === 'DIMSTYLE' ? [value(entity, 105)] : [value(entity, 5)]))
		.filter(Boolean);
	assert.equal(new Set(handles).size, handles.length, 'handles are unique');
	const inches = entities(sketch.exportDXF({ sheet: true, units: 'in' }).content);
	near(
		Number(value(inches.find(entity => value(entity, 1)?.startsWith('Plate'))!, 40)) * 25.4,
		Number(value(title, 40)),
		1e-6
	);
});

test('dimensions become lines, arcs, arrowheads and texts of a DXF', () => {
	const dimensions: DrawnShapes = {
		paths: [
			{
				points: [
					{ x: 0, y: 10 },
					{ x: 100, y: 10 },
				],
				closed: false,
			},
			{
				points: [
					{ x: 0, y: 10 },
					{ x: 6, y: 11 },
					{ x: 6, y: 9 },
				],
				closed: true,
				filled: true,
			},
		],
		arcs: [{ center: { x: 5, y: 5 }, radius: 4, from: 0, to: Math.PI / 2 }],
		texts: [{ text: 'R5', at: { x: 50, y: 12 }, height: 3.5, angle: Math.PI / 2, centered: 'both', narrowing: 1 }],
	};
	const drawn = entities(plate().exportDXF({ dimensions }).content).filter(entity => value(entity, 8) === 'dimensions');
	assert.deepEqual(
		drawn.map(({ type }) => type),
		['LWPOLYLINE', 'SOLID', 'ARC', 'TEXT']
	);
	const [, solid, arc, text] = drawn;
	assert.deepEqual(
		[10, 11, 12, 13].map(code => numbers(solid, code)[0]),
		[0, 6, 6, 6]
	);
	assert.deepEqual([numbers(arc, 50)[0], numbers(arc, 51)[0]], [0, 90]);
	assert.deepEqual(
		[72, 73, 50, 11].map(code => numbers(text, code)[0]),
		[1, 2, 90, 50]
	);
});

test('drawn dimensions are read back in the sketch', () => {
	const view = new Viewport();
	view.zoom = 2;
	[view.panX, view.panY] = [100, 200];
	const line = { stroke: '#000', 'stroke-width': 1 };
	const { paths, arcs, texts } = readShapes(
		element('g', {}, [
			element('line', { x1: 100, y1: 200, x2: 180, y2: 200, ...line, 'marker-end': 'url(#dim-arrow)' }),
			element('polygon', { points: '0,0 1,0 1,1', fill: 'transparent' }),
			// A quarter from the right to the bottom of the screen, clockwise there.
			element('path', { d: 'M 120 200 A 20 20 0 0 1 100 220', ...line, fill: 'none', 'marker-end': 'url(#dim-arrow)' }),
			element('path', { d: 'M 100 200 L 110 200 L 110 210 Z', fill: '#000' }),
			element('g', { transform: 'translate(140, 180) rotate(-90)' }, [
				element('text', { x: 0, y: 0, 'font-size': 12 }, '80'),
				element('text', { x: 0, y: 17, 'font-size': 12 }, 'below'),
			]),
		]),
		view
	);
	assert.deepEqual(
		paths.map(({ closed, filled }) => [closed, !!filled]),
		[
			[false, false],
			[true, true],
			[true, true],
			[true, true],
		]
	);
	nearPoint(paths[0].points[1], 40, 0);
	nearPoint(paths[1].points[0], 40, 0);
	nearPoint(paths[1].points[1], 34, -2.625 / 2);
	assert.equal(arcs.length, 1);
	nearPoint(arcs[0].center, 0, 0);
	near(arcs[0].radius, 10);
	near(Math.cos(arcs[0].from), 0);
	near(Math.sin(arcs[0].from), -1);
	near(Math.cos(arcs[0].to), 1);
	// The arrow at the bottom end of the arc points left.
	nearPoint(paths[2].points[0], 0, -10);
	assert.ok(paths[2].points[1].x > 5);
	assert.deepEqual(
		texts.map(({ text }) => text),
		['80', 'below']
	);
	nearPoint(texts[0].at, 20, 10);
	near(texts[0].angle, Math.PI / 2);
	nearPoint(texts[1].at, 28.5, 10);
});

test('dimension texts on paper are 3.5 mm high', () => {
	const { texts } = readShapes(element('text', { 'font-size': 12 }, '80'), paperViewport('1:2'));
	near(texts[0].height, 7);
});
