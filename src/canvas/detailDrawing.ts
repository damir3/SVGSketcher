import { ellipseAxes, ellipseParameterAtPoint } from '../math/ellipse';
import type { GeoCurve } from '../math/intersection';
import type { SketchRegion } from '../math/regions';
import { getTextContours } from '../math/textContours';
import { Vec2, type XY } from '../math/vector';
import { centerStrokes } from '../model/centerLines';
import { DETAIL_CAPTION, detailCenter, detailRadius, type DetailView } from '../model/detailViews';
import { hatchedRegions, hatchLines } from '../model/hatching';
import { type DrawingLineType, isDrawingLineType, type LineType } from '../model/lineTypes';
import { type DrawingSheet, paperToSketch, scaleFactor, sketchToPaper } from '../model/sheet';
import type { SketchDocument } from '../model/sketch';
import { allFrameParts } from '../model/textFrames';
import type { LabelBox } from './dimensionGeometry';
import { type PaperDrawing, type PaperLines, SHEET_LINE_WIDTH } from './sheetDrawing';
import { DRAWING_LINE_STYLES } from './styles';

const THIN = SHEET_LINE_WIDTH / 2;
/** How far a curve and the lines in its place may be apart, in millimeters of paper. */
const TOLERANCE = 0.005;
const MOST_STEPS = 20000;
const LETTER_HEIGHT = 5;
const TWO_PI = 2 * Math.PI;

type Polyline = { points: Vec2[]; closed: boolean };

/** Points along an arc in the order that it is drawn. */
function arcPoints(
	radius: number,
	from: number,
	sweep: number,
	tolerance: number,
	at: (angle: number) => Vec2
): Vec2[] {
	const step = Math.sqrt((8 * tolerance) / Math.max(radius, tolerance));
	const count = Math.min(MOST_STEPS, Math.max(8, Math.ceil(Math.abs(sweep) / step)));
	return Array.from({ length: count + 1 }, (_, i) => at(from + (sweep * i) / count));
}

/** From one angle to another in the given direction, never nothing. */
function sweepOf(from: number, to: number, clockwise: boolean): number {
	const turn = (((clockwise ? from - to : to - from) % TWO_PI) + TWO_PI) % TWO_PI || TWO_PI;
	return clockwise ? -turn : turn;
}

function bezierPoints([p0, p1, p2, p3]: readonly XY[], tolerance: number): Vec2[] {
	const bend = Math.max(
		Math.hypot(p0.x - 2 * p1.x + p2.x, p0.y - 2 * p1.y + p2.y),
		Math.hypot(p1.x - 2 * p2.x + p3.x, p1.y - 2 * p2.y + p3.y)
	);
	const count = Math.min(MOST_STEPS, Math.max(1, Math.ceil(Math.sqrt((6 * bend) / (8 * tolerance)))));
	return Array.from({ length: count + 1 }, (_, i) => {
		const t = i / count;
		const [a, b, c, d] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
		return new Vec2(a * p0.x + b * p1.x + c * p2.x + d * p3.x, a * p0.y + b * p1.y + c * p2.y + d * p3.y);
	});
}

/** A curve as short straight lines. */
export function flattenCurve(curve: GeoCurve, tolerance: number): Polyline {
	switch (curve.type) {
		case 'segment':
			return { points: [curve.p1, curve.p2], closed: false };
		case 'circle': {
			const { center, radius } = curve;
			const at = (angle: number) => Vec2.fromPolar(radius, angle).add(center);
			return { points: arcPoints(radius, 0, TWO_PI, tolerance, at).slice(0, -1), closed: true };
		}
		case 'arc': {
			const { center, radius, start, end, clockwise } = curve;
			const from = center.angleToPoint(start);
			const sweep = sweepOf(from, center.angleToPoint(end), clockwise);
			const at = (angle: number) => Vec2.fromPolar(radius, angle).add(center);
			return { points: arcPoints(radius, from, sweep, tolerance, at), closed: false };
		}
		case 'ellipse':
		case 'elliptical_arc': {
			const { center } = curve;
			const radii = center.distancesTo(curve.majorAxisPoint, curve.minorAxisPoint);
			const { axisU, axisV } = ellipseAxes(center.angleToPoint(curve.majorAxisPoint));
			const at = (angle: number) =>
				center
					.clone()
					.addScaledVector(axisU, radii.x * Math.cos(angle))
					.addScaledVector(axisV, radii.y * Math.sin(angle));
			const size = Math.max(radii.x, radii.y);
			if (curve.type === 'ellipse')
				return { points: arcPoints(size, 0, TWO_PI, tolerance, at).slice(0, -1), closed: true };
			const [from, to] = [curve.start, curve.end].map(p => ellipseParameterAtPoint(p, center, radii, axisU, axisV));
			return { points: arcPoints(size, from, sweepOf(from, to, curve.clockwise), tolerance, at), closed: false };
		}
		case 'spline':
			return {
				points: curve.bezierSegments.flatMap((segment, i) =>
					bezierPoints(segment as readonly XY[], tolerance).slice(i ? 1 : 0)
				),
				closed: false,
			};
	}
}

/** What of a line is inside a circle. */
export function clipToCircle({ points, closed }: Polyline, center: XY, radius: number): Polyline[] {
	const isInside = ({ x, y }: XY) => Math.hypot(x - center.x, y - center.y) <= radius;
	if (points.every(isInside)) return points.length > 1 ? [{ points, closed }] : [];
	const runs: Vec2[][] = [];
	let run: Vec2[] = [];
	const finish = () => {
		if (run.length > 1) runs.push(run);
		run = [];
	};
	const last = closed ? points.length : points.length - 1;
	for (let i = 0; i < last; i++) {
		const [a, b] = [points[i], points[(i + 1) % points.length]];
		const [dx, dy, x, y] = [b.x - a.x, b.y - a.y, a.x - center.x, a.y - center.y];
		const [square, half] = [dx * dx + dy * dy, dx * x + dy * y];
		const under = half * half - square * (x * x + y * y - radius * radius);
		if (square === 0 || under <= 0) {
			if (square !== 0) finish();
			continue;
		}
		const root = Math.sqrt(under);
		const [from, to] = [Math.max(0, (-half - root) / square), Math.min(1, (-half + root) / square)];
		if (from >= to) {
			finish();
			continue;
		}
		if (from > 0) finish();
		if (!run.length) run.push(from > 0 ? a.clone().lerp(b, from) : a);
		run.push(to < 1 ? a.clone().lerp(b, to) : b);
		if (to < 1) finish();
	}
	const wraps = closed && run.length > 1 && runs.length > 0 && isInside(points[0]);
	// The line goes on through its first point.
	if (wraps) runs[0] = [...run, ...runs[0].slice(1)];
	else finish();
	return runs.map(each => ({ points: each, closed: false }));
}

/** The lines of a view, in the sketch and clipped to it. */
function collectLines(
	sketch: SketchDocument,
	sheet: DrawingSheet,
	detail: DetailView,
	center: Vec2,
	regions: readonly SketchRegion[]
): { width: number; dash?: DrawingLineType; paths: Polyline[] }[] {
	const factor = scaleFactor(detail.scale);
	const tolerance = TOLERANCE / factor;
	const groups = new Map<string, { width: number; dash?: DrawingLineType; paths: Polyline[] }>();
	const add = (line: Polyline, width: number, dash?: DrawingLineType) => {
		const paths = clipToCircle(line, center, detail.radius);
		if (!paths.length) return;
		const key = `${width} ${dash}`;
		const group = groups.get(key) ?? { width, ...(dash && { dash }), paths: [] };
		group.paths.push(...paths);
		groups.set(key, group);
	};
	const addDashed = (line: Polyline, type: DrawingLineType) =>
		add(line, SHEET_LINE_WIDTH * DRAWING_LINE_STYLES[type].exportWidthFactor, type);

	const frames = allFrameParts(sketch);
	for (const primitive of sketch.getCurvePrimitives()) {
		const type = ((primitive as { lineType?: LineType }).lineType ??
			((primitive as { isConstruction?: boolean }).isConstruction ? 'construction' : 'solid')) as LineType;
		if (frames.has(primitive.id) || (type !== 'solid' && !isDrawingLineType(type))) continue;
		const curve = primitive.toGeoCurve(sketch);
		if (!curve) continue;
		const line = flattenCurve(curve, tolerance);
		if (isDrawingLineType(type)) addDashed(line, type);
		else add(line, SHEET_LINE_WIDTH);
	}
	for (const [from, to] of centerStrokes(sketch))
		addDashed({ points: [Vec2.from(from), Vec2.from(to)], closed: false }, 'centerline');
	for (const { region, hatch, step } of hatchedRegions(sketch, regions)) {
		// As far apart on the paper as in the main view.
		const apart = (step * scaleFactor(sheet.scale)) / factor;
		const near = region.points.length ? hatchLines(region, hatch.angle, apart) : [];
		for (const points of near) add({ points, closed: false }, THIN);
	}
	for (const text of sketch.texts.values()) {
		for (const { contours } of getTextContours(text, sketch) ?? []) {
			for (const contour of contours) {
				const points = contour.flatMap(segment =>
					segment.type === 'line'
						? [new Vec2(...segment.a), new Vec2(...segment.b)]
						: bezierPoints(
								[segment.p0, segment.p1, segment.p2, segment.p3].map(([x, y]) => ({ x, y })),
								tolerance
							)
				);
				add({ points, closed: false }, THIN);
			}
		}
	}
	return [...groups.values()];
}

/** Where the letter at a part is, on the paper: the middle of it. */
function letterPlace(sketch: SketchDocument, sheet: DrawingSheet, detail: DetailView): Vec2 {
	const corner = (detail.radius * scaleFactor(sheet.scale) + LETTER_HEIGHT * 0.8) * Math.SQRT1_2;
	return sketchToPaper(sheet, detailCenter(sketch, detail)).add({ x: corner, y: -corner });
}

/** The places of the letters at the parts, in the sketch. */
export function detailLetters(sketch: SketchDocument, sheet: DrawingSheet): LabelBox[] {
	const size = (1.4 * LETTER_HEIGHT) / scaleFactor(sheet.scale);
	return (sheet.details ?? []).map(detail => ({
		center: paperToSketch(sheet, letterPlace(sketch, sheet, detail)),
		angle: 0,
		size: new Vec2(size, size),
	}));
}

/** The detail views: a circle with a letter around each part, and the part enlarged, all in millimeters of paper. */
export function drawDetail(
	sketch: SketchDocument,
	sheet: DrawingSheet,
	detail: DetailView,
	regions: readonly SketchRegion[]
): PaperDrawing {
	const center = detailCenter(sketch, detail);
	const factor = scaleFactor(detail.scale);
	const part = sketchToPaper(sheet, center);
	const partRadius = detail.radius * scaleFactor(sheet.scale);
	const radius = detailRadius(detail);
	const lines = collectLines(sketch, sheet, detail, center, regions).map(
		({ paths, ...style }): PaperLines => ({
			...style,
			paths: paths.map(({ points, closed }) => ({
				points: points.map(({ x, y }) => ({
					x: detail.x + (x - center.x) * factor,
					y: detail.y - (y - center.y) * factor,
				})),
				closed,
			})),
		})
	);
	const text = { centered: true, height: LETTER_HEIGHT, narrowing: 1 };
	const letter = letterPlace(sketch, sheet, detail);
	return {
		lines,
		circles: [
			{ x: part.x, y: part.y, radius: partRadius, width: THIN },
			{ x: detail.x, y: detail.y, radius, width: THIN },
		],
		texts: [
			{ ...text, text: detail.letter, x: letter.x, y: letter.y + LETTER_HEIGHT / 2 },
			{
				...text,
				text: `${detail.letter} (${detail.scale})`,
				x: detail.x,
				y: detail.y - radius - DETAIL_CAPTION + LETTER_HEIGHT,
			},
		],
	};
}

/** All detail views of the sheet. */
export const drawDetails = (
	sketch: SketchDocument,
	sheet: DrawingSheet,
	regions: readonly SketchRegion[]
): PaperDrawing[] => (sheet.details ?? []).map(detail => drawDetail(sketch, sheet, detail, regions));
