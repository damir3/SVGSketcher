import { distanceToSegment } from '../math/hitTest';
import { Vec2, type XY } from '../math/vector';
import type { SurfaceFinish, ToleranceKind } from '../model/drawingSymbols';
import { DIM_ARROWS, STROKE_WIDTH } from './styles';
import { createSvgCircle, createSvgLine, createSvgPath, fmtCoord, renderDimensionLabel } from './svg';

/** Height of the capital letters of dimensions, in pixels. Symbols have the proportions of ISO 7083 to it. */
const LETTER = 8.6;
const LETTER_WIDTH = 7.5;
/** Height of the boxes of a tolerance frame, and of a datum. */
export const FRAME_HEIGHT = 2 * LETTER;
const SQRT3 = Math.sqrt(3);

interface SymbolPath {
	points: Vec2[];
	closed?: boolean;
	filled?: boolean;
}

/** A drawn symbol, in pixels with y down. */
export interface SymbolShape {
	paths: SymbolPath[];
	circles: { center: Vec2; radius: number }[];
	texts: { text: string; at: Vec2; angle: number }[];
}

const empty = (): SymbolShape => ({ paths: [], circles: [], texts: [] });

export function joinShapes(...shapes: SymbolShape[]): SymbolShape {
	return {
		paths: shapes.flatMap(({ paths }) => paths),
		circles: shapes.flatMap(({ circles }) => circles),
		texts: shapes.flatMap(({ texts }) => texts),
	};
}

/** Turns a shape about its origin, clockwise on the screen, and then moves it. */
export function placeShape({ paths, circles, texts }: SymbolShape, to: XY, angle = 0): SymbolShape {
	const origin = new Vec2(0, 0);
	const place = (point: Vec2) => point.clone().rotateAround(origin, angle).add(to);
	return {
		paths: paths.map(path => ({ ...path, points: path.points.map(place) })),
		circles: circles.map(({ center, radius }) => ({ center: place(center), radius })),
		texts: texts.map(({ text, at, angle: own }) => ({ text, at: place(at), angle: own + angle })),
	};
}

type Pair = readonly [x: number, y: number];
const path = (points: readonly Pair[], closed = false, filled = false): SymbolPath => ({
	points: points.map(([x, y]) => new Vec2(x, y)),
	closed,
	filled,
});

/** Half a circle upwards. */
const arch = Array.from({ length: 25 }, (_, i): Pair => {
	const angle = Math.PI + (i * Math.PI) / 24;
	return [0.85 * Math.cos(angle), 0.4 + 0.85 * Math.sin(angle)];
});

/** An arrow of run-out, up to the right from a place on the base line. */
function runoutArrow(x: number): SymbolPath[] {
	const tip = new Vec2(x + 0.7, -0.8);
	const from = new Vec2(x - 0.5, 0.8);
	const along = tip.clone().sub(from).normalizeOrNull()!;
	const side = new Vec2(-along.y, along.x).multiplyScalar(0.2);
	const base = tip.clone().addScaledVector(along, -0.6);
	return [
		{ points: [from, tip] },
		{ points: [tip, base.clone().add(side), base.clone().sub(side)], closed: true, filled: true },
	];
}

/** In a square from -1 to 1, with y down. */
const toleranceShapes: Record<ToleranceKind, { paths?: SymbolPath[]; circles?: [x: number, y: number, r: number][] }> =
	{
		straightness: {
			paths: [
				path([
					[-0.9, 0],
					[0.9, 0],
				]),
			],
		},
		flatness: {
			paths: [
				path(
					[
						[-1, 0.5],
						[-0.4, -0.5],
						[1, -0.5],
						[0.4, 0.5],
					],
					true
				),
			],
		},
		circularity: { circles: [[0, 0, 0.7]] },
		cylindricity: {
			paths: [
				path([
					[-0.95, 0.75],
					[-0.1, -0.8],
				]),
				path([
					[0.1, 0.8],
					[0.95, -0.75],
				]),
			],
			circles: [[0, 0, 0.48]],
		},
		line_profile: { paths: [path(arch)] },
		surface_profile: { paths: [path(arch, true)] },
		parallelism: {
			paths: [
				path([
					[-0.7, 0.8],
					[0.1, -0.8],
				]),
				path([
					[-0.1, 0.8],
					[0.7, -0.8],
				]),
			],
		},
		perpendicularity: {
			paths: [
				path([
					[-0.8, 0.7],
					[0.8, 0.7],
				]),
				path([
					[0, 0.7],
					[0, -0.8],
				]),
			],
		},
		angularity: {
			paths: [
				path([
					[0.7, -0.7],
					[-0.85, 0.6],
					[0.85, 0.6],
				]),
			],
		},
		position: {
			paths: [
				path([
					[-0.95, 0],
					[0.95, 0],
				]),
				path([
					[0, -0.95],
					[0, 0.95],
				]),
			],
			circles: [[0, 0, 0.55]],
		},
		concentricity: {
			circles: [
				[0, 0, 0.8],
				[0, 0, 0.42],
			],
		},
		symmetry: {
			paths: [
				path([
					[-0.5, -0.5],
					[0.5, -0.5],
				]),
				path([
					[-0.95, 0],
					[0.95, 0],
				]),
				path([
					[-0.5, 0.5],
					[0.5, 0.5],
				]),
			],
		},
		circular_runout: { paths: runoutArrow(0) },
		total_runout: {
			paths: [
				...runoutArrow(-0.4),
				...runoutArrow(0.45),
				path([
					[-0.9, 0.8],
					[-0.05, 0.8],
				]),
			],
		},
	};

const textWidth = (text: string) => text.length * LETTER_WIDTH;

export interface ToleranceFrame {
	kind: ToleranceKind;
	/** With the sign of a diameter, when the zone is a cylinder. */
	value: string;
	/** A letter in a circle behind the value. */
	modifier?: string;
	datums: readonly string[];
}

/** A frame with its middle left at the origin, and how long it is. */
export function toleranceFrame({ kind, value, modifier, datums }: ToleranceFrame): SymbolShape & { width: number } {
	const shape = empty();
	const half = FRAME_HEIGHT / 2;
	let x = 0;
	const cell = (width: number) => {
		x += width;
		return x - width / 2;
	};
	const border = () => {
		shape.paths.push(
			path([
				[x, -half],
				[x, half],
			])
		);
	};

	// A sketch file may name a kind that this version does not know.
	const { paths = [], circles = [] } = Object.hasOwn(toleranceShapes, kind) ? toleranceShapes[kind] : {};
	const middle = cell(FRAME_HEIGHT + 4);
	const size = LETTER * 0.72;
	for (const { points, ...rest } of paths) {
		shape.paths.push({ ...rest, points: points.map(point => new Vec2(middle + point.x * size, point.y * size)) });
	}
	for (const [cx, cy, r] of circles) {
		shape.circles.push({ center: new Vec2(middle + cx * size, cy * size), radius: r * size });
	}
	border();

	const ring = modifier ? 13 : 0;
	const width = Math.max(FRAME_HEIGHT, textWidth(value) + 8 + ring);
	const start = x;
	cell(width);
	shape.texts.push({ text: value, at: new Vec2(start + (width - ring) / 2, 0), angle: 0 });
	if (modifier) {
		const center = new Vec2(start + width - ring / 2 - 3, 0);
		shape.circles.push({ center, radius: 6.5 });
		shape.texts.push({ text: modifier, at: center.clone(), angle: 0 });
	}
	for (const datum of datums) {
		border();
		shape.texts.push({ text: datum, at: new Vec2(cell(Math.max(FRAME_HEIGHT, textWidth(datum) + 8)), 0), angle: 0 });
	}
	shape.paths.push(
		path(
			[
				[0, -half],
				[x, -half],
				[x, half],
				[0, half],
			],
			true
		)
	);
	return { ...shape, width: x };
}

/** Heights of the short and the long leg of a surface symbol. */
const FINISH_LEGS = [1.4 * LETTER, 3 * LETTER] as const;

/** A surface symbol that stands on the origin, and where it ends to the left and to the right. */
export function finishSymbol(finish: SurfaceFinish, text: string): SymbolShape & { left: number; right: number } {
	const shape = empty();
	const [short, long] = FINISH_LEGS;
	const [left, top] = [-short / SQRT3, long / SQRT3];
	const right = text ? top + textWidth(text) + 8 : top;
	const legs: Pair[] = [
		[left, -short],
		[0, 0],
		[top, -long],
	];
	if (text) legs.push([right, -long]);
	shape.paths.push(path(legs));
	if (finish === 'machined')
		shape.paths.push(
			path([
				[left, -short],
				[-left, -short],
			])
		);
	// Touches both legs, and is as high as the short one.
	if (finish === 'unmachined') shape.circles.push({ center: new Vec2(0, (-2 * short) / 3), radius: short / 3 });
	if (text) shape.texts.push({ text, at: new Vec2((top + right) / 2 + 1, -long + LETTER + 0.5), angle: 0 });
	return { ...shape, left, right };
}
export const FINISH_HEIGHT = FINISH_LEGS[1];

/** The filled triangle of a datum: its base is on the surface, and its top is at the origin plus height along up. */
export function datumTriangle(at: Vec2, up: Vec2): { shape: SymbolShape; top: Vec2 } {
	const side = new Vec2(-up.y, up.x).multiplyScalar(0.55 * LETTER);
	const top = at.clone().addScaledVector(up, 0.95 * LETTER);
	const points = [at.clone().add(side), top, at.clone().sub(side)];
	return { shape: { ...empty(), paths: [{ points, closed: true, filled: true }] }, top };
}

export function letterBox(letter: string): SymbolShape {
	const half = FRAME_HEIGHT / 2;
	const wide = Math.max(half, textWidth(letter) / 2 + 4);
	return {
		...empty(),
		paths: [
			path(
				[
					[-wide, -half],
					[wide, -half],
					[wide, half],
					[-wide, half],
				],
				true
			),
		],
		texts: [{ text: letter, at: new Vec2(0, 0), angle: 0 }],
	};
}

export interface NoteDrawing {
	shape: SymbolShape;
	/** Lines from the curve to the symbol. */
	lines: [Vec2, Vec2][];
	/** The end of the first line that touches the curve. */
	arrow?: boolean;
	/** The box around the symbol. */
	box: { center: Vec2; angle: number; size: Vec2 };
}

export function renderNote(parent: SVGElement, { shape, lines, arrow }: NoteDrawing, color: string, selected: boolean) {
	const attrs = { stroke: color, 'stroke-width': STROKE_WIDTH.dimension };
	lines.forEach(([from, to], index) => {
		const marker = arrow && index === 0 ? { 'marker-end': selected ? DIM_ARROWS.selected : DIM_ARROWS.default } : {};
		createSvgLine(from, to, { ...attrs, ...marker }, parent);
	});
	for (const { points, closed, filled } of shape.paths) {
		const d = `M ${points.map(({ x, y }) => `${fmtCoord(x)} ${fmtCoord(y)}`).join(' L ')}${closed ? ' Z' : ''}`;
		createSvgPath(d, filled ? { fill: color } : { ...attrs, fill: 'none', 'stroke-linejoin': 'round' }, parent);
	}
	for (const { center, radius } of shape.circles) createSvgCircle(center, radius, { ...attrs, fill: 'none' }, parent);
	for (const { text, at, angle } of shape.texts) {
		renderDimensionLabel(parent, at, text, color, 'linear', { angleDeg: (angle * 180) / Math.PI });
	}
}

export function distanceToNote(screen: Vec2, { lines, box }: NoteDrawing): number {
	const { x, y } = screen.clone().sub(box.center).rotateAround(new Vec2(0, 0), -box.angle);
	return Math.min(
		...lines.map(([from, to]) => distanceToSegment(screen, from, to)),
		Math.hypot(Math.max(0, Math.abs(x) - box.size.x / 2), Math.max(0, Math.abs(y) - box.size.y / 2))
	);
}
