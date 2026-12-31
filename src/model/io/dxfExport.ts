import { DRAWING_LINE_STYLES, SVG_EXPORT_STYLE } from '../../canvas/styles';
import { drawDetails } from '../../canvas/detailDrawing';
import { paperShapes, SHEET_LINE_WIDTH, sheetShapes } from '../../canvas/sheetDrawing';
import { AABB } from '../../math/aabb';
import { ellipseAxes, ellipseParameterAtPoint } from '../../math/ellipse';
import { findSketchRegions, type SketchRegion } from '../../math/regions';
import type { BezierSegment } from '../../math/spline';
import { getTextContours, type TextContourSegment } from '../../math/textContours';
import { Vec2, type XY } from '../../math/vector';
import { centerStrokes } from '../centerLines';
import type { DrawnShapes } from '../drawnShapes';
import { hatchedRegions } from '../hatching';
import { type DrawingLineType, DRAWING_LINE_TYPES, isDrawingLineType, type LineType } from '../lineTypes';
import { scaleFactor } from '../sheet';
import type { SketchDocument } from '../sketch';
import {
	DXF_CONSTRUCTION_LAYER,
	DXF_DIMENSION_LAYER,
	DXF_DETAIL_LAYER,
	DXF_HATCH_LAYER,
	DXF_LINETYPES,
	DXF_SHEET_LAYER,
	DXF_TEXT_LAYER,
	DXF_UNITS,
	type DxfUnit,
} from './dxfFormat';

export interface DxfExportOptions {
	/** Units of the coordinates in the file. The sketch itself is in millimeters. */
	units?: DxfUnit;
	engineeringLines?: boolean;
	construction?: boolean;
	/** The frame and the title block, enlarged around the drawing, which keeps its real size. */
	sheet?: boolean;
	/** Dimensions as they are drawn. A DXF gets them as plain lines and texts. */
	dimensions?: DrawnShapes;
}

export interface DxfExportResult {
	content: string;
	/** Texts left out because their font is not loaded. */
	skippedTexts: number;
}

type Tag = [code: number, value: string | number];

const MODEL_SPACE = '1F';
const PAPER_SPACE = '1B';
const FIRST_ENTITY_HANDLE = 0x100;
const TWO_PI = 2 * Math.PI;
const DXF_TEXT_STYLE = 'Arial';

/** Group codes that hold real numbers. Every other numeric group is an integer or a handle. */
const isRealGroup = (code: number) => (code >= 10 && code <= 59) || (code >= 210 && code <= 239);

function formatValue(code: number, value: string | number): string {
	if (typeof value === 'string' || !isRealGroup(code)) return String(value);
	// Exponents are not accepted by every reader.
	const text = value.toFixed(12).replace(/0+$/, '');
	const real = text.endsWith('.') ? `${text}0` : text;
	return real === '-0.0' ? '0.0' : real;
}

/** Knots keep every digit, so that a spline read back has the same ones. */
function formatKnot(knot: number): string {
	const text = String(knot);
	return text.includes('e') ? formatValue(40, knot) : text.includes('.') ? text : `${text}.0`;
}

const toDegrees = (radians: number) => ((((radians * 180) / Math.PI) % 360) + 360) % 360;

/** Writes the geometry of a sketch as an ASCII DXF for AutoCAD 2000, the oldest version most software reads. */
export function exportSketchToDXF(sketch: SketchDocument, options: DxfExportOptions = {}): DxfExportResult {
	const unit = DXF_UNITS[options.units ?? 'mm'];
	const scale = 1 / unit.millimeters;
	const sheet = options.sheet ? sketch.sheet : null;
	const entities: Tag[] = [];
	let handle = FIRST_ENTITY_HANDLE;
	let skippedTexts = 0;

	const layerOf = (type: LineType): string | null => {
		if (type === 'solid') return '0';
		if (type === 'construction') return options.construction ? DXF_CONSTRUCTION_LAYER : null;
		if (isDrawingLineType(type)) return options.engineeringLines === false ? null : DRAWING_LINE_STYLES[type].layer;
		return null;
	};
	const curveLayer = (isConstruction?: boolean) => layerOf(isConstruction ? 'construction' : 'solid');
	const point = (p: XY, code = 10): Tag[] => [
		[code, p.x * scale],
		[code + 10, p.y * scale],
		[code + 20, 0],
	];
	const addEntity = (
		type: string,
		subclass: string,
		layer: string,
		tags: Tag[],
		width?: number,
		dash?: DrawingLineType
	): void => {
		entities.push(
			[0, type],
			[5, (handle++).toString(16).toUpperCase()],
			[330, MODEL_SPACE],
			[100, 'AcDbEntity'],
			[8, layer],
			...(dash ? ([[6, DXF_LINETYPES[dash]]] satisfies Tag[]) : []),
			...(width === undefined ? [] : [lineWeight(width)]),
			[100, subclass],
			...tags
		);
	};
	const addLine = (a: XY, b: XY, layer: string) => {
		if (a.x !== b.x || a.y !== b.y) addEntity('LINE', 'AcDbLine', layer, [...point(a), ...point(b, 11)]);
	};
	const addSpline = (controlPoints: readonly XY[], knots: readonly number[], closed: boolean, layer: string) => {
		addEntity('SPLINE', 'AcDbSpline', layer, [
			[210, 0],
			[220, 0],
			[230, 1],
			[70, closed ? 9 : 8],
			[71, 3],
			[72, knots.length],
			[73, controlPoints.length],
			[74, 0],
			...knots.map((knot): Tag => [40, formatKnot(knot)]),
			...controlPoints.flatMap(p => point(p)),
		]);
	};
	const addBezierChain = (segments: ReadonlyArray<readonly XY[]>, closed: boolean, layer: string) => {
		if (!segments.length) return;
		const knots = [0];
		for (let i = 0; i <= segments.length; i++) knots.push(i, i, i);
		knots.push(segments.length);
		addSpline([segments[0][0], ...segments.flatMap(segment => segment.slice(1))], knots, closed, layer);
	};
	const resolve = (...ids: string[]): Vec2[] | null => {
		const points = ids.map(id => sketch.points.get(id));
		return points.every(p => p !== undefined) ? points.map(p => Vec2.from(p!)) : null;
	};
	const addEllipse = (
		[center, major, minor, start, end]: Vec2[],
		clockwise: boolean | undefined,
		layer: string
	): void => {
		const radii = center.distancesTo(major, minor);
		let angle = center.angleToPoint(major);
		// DXF needs the longer axis first.
		if (radii.y > radii.x) {
			radii.set(radii.y, radii.x);
			angle += Math.PI / 2;
		}
		if (radii.y <= 0) return;
		const { axisU, axisV } = ellipseAxes(angle);
		let startParam = 0;
		let endParam = TWO_PI;
		if (start && end) {
			// DXF arcs always run counterclockwise.
			const [from, to] = clockwise ? [end, start] : [start, end];
			startParam = ellipseParameterAtPoint(from, center, radii, axisU, axisV);
			endParam = ellipseParameterAtPoint(to, center, radii, axisU, axisV);
			if (endParam <= startParam) endParam += TWO_PI;
		}
		addEntity('ELLIPSE', 'AcDbEllipse', layer, [
			...point(center),
			...point(axisU.multiplyScalar(radii.x), 11),
			[210, 0],
			[220, 0],
			[230, 1],
			[40, radii.y / radii.x],
			[41, startParam],
			[42, endParam],
		]);
	};
	const addContour = (contour: readonly TextContourSegment[]): void => {
		for (let i = 0; i < contour.length; ) {
			const { type } = contour[i];
			let end = i + 1;
			while (end < contour.length && contour[end].type === type) end++;
			const run = contour.slice(i, end);
			const closed = run.length === contour.length;
			if (type === 'cubic') {
				const segments = run.flatMap(s => (s.type === 'cubic' ? [[s.p0, s.p1, s.p2, s.p3].map(toXY)] : []));
				addBezierChain(segments, closed, DXF_TEXT_LAYER);
			} else {
				const vertices = run.flatMap(s => (s.type === 'line' ? [s.a] : []));
				const last = run[run.length - 1];
				if (!closed && last.type === 'line') vertices.push(last.b);
				addEntity('LWPOLYLINE', 'AcDbPolyline', DXF_TEXT_LAYER, [
					[90, vertices.length],
					[70, closed ? 1 : 0],
					...vertices.flatMap(([x, y]): Tag[] => [
						[10, x * scale],
						[20, y * scale],
					]),
				]);
			}
			i = end;
		}
	};

	const addShapes = ({ paths, arcs, texts }: DrawnShapes, layer: string): void => {
		for (const { points, closed, filled, width, dash } of paths) {
			if (filled && (points.length === 3 || points.length === 4)) {
				const [a, b, c, d = c] = points;
				// The last two corners of a solid go crosswise.
				addEntity(
					'SOLID',
					'AcDbTrace',
					layer,
					[a, b, d, c].flatMap((p, i) => point(p, 10 + i))
				);
			} else {
				addEntity(
					'LWPOLYLINE',
					'AcDbPolyline',
					layer,
					[
						[90, points.length],
						// Dashes go on past the corners.
						[70, (closed ? 1 : 0) + (dash ? 128 : 0)],
						...points.flatMap(({ x, y }): Tag[] => [
							[10, x * scale],
							[20, y * scale],
						]),
					],
					width,
					dash
				);
			}
			for (const p of points) drawn.push(p);
		}
		for (const { center, radius, from, to, width } of arcs) {
			const circle: Tag[] = [...point(center), [40, radius * scale]];
			if (to - from >= TWO_PI - 1e-9) addEntity('CIRCLE', 'AcDbCircle', layer, circle, width);
			else {
				addEntity('ARC', 'AcDbCircle', layer, [
					...circle,
					[100, 'AcDbArc'],
					[50, toDegrees(from)],
					[51, toDegrees(to)],
				]);
			}
		}
		for (const { text, at, height, angle, centered, narrowing } of texts) {
			addEntity('TEXT', 'AcDbText', layer, [
				...point(at),
				[40, height * scale],
				[1, formatText(text)],
				[50, toDegrees(angle)],
				[41, narrowing],
				[7, DXF_TEXT_STYLE],
				...(centered ? ([[72, 1], ...point(at, 11)] satisfies Tag[]) : []),
				[100, 'AcDbText'],
				...(centered === 'both' ? ([[73, 2]] satisfies Tag[]) : []),
			]);
		}
	};

	/** A pattern of lines that the program that opens the file draws and can change. */
	const addHatch = ({ points, holes }: SketchRegion, angle: number, step: number): void => {
		const turn = (angle * Math.PI) / 180;
		addEntity('HATCH', 'AcDbHatch', DXF_HATCH_LAYER, [
			[10, 0],
			[20, 0],
			[30, 0],
			[210, 0],
			[220, 0],
			[230, 1],
			// Parallel lines, 1/8 inch apart when they are not scaled.
			[2, 'ANSI31'],
			[70, 0],
			[71, 0],
			[91, 1 + holes.length],
			...[points, ...holes].flatMap((ring, index): Tag[] => [
				[92, index ? 18 : 3],
				[72, 0],
				[73, 1],
				[93, ring.length],
				...ring.flatMap(({ x, y }): Tag[] => [
					[10, x * scale],
					[20, y * scale],
				]),
				[97, 0],
			]),
			[75, 0],
			[76, 1],
			[52, angle - 45],
			[41, step / 3.175],
			[77, 0],
			[78, 1],
			[53, angle],
			[43, 0],
			[44, 0],
			[45, -Math.sin(turn) * step * scale],
			[46, Math.cos(turn) * step * scale],
			[79, 0],
			[98, 0],
		]);
	};

	const drawn: XY[] = [];
	const usedPoints = new Set<string>();
	const textFrameLines = new Set<string>();
	for (const text of sketch.texts.values()) {
		for (const id of text.rectangleLineIds ?? []) textFrameLines.add(id);
		for (const id of text.rectanglePointIds ?? []) usedPoints.add(id);
	}
	for (const { map } of sketch.getPrimitiveCollections()) {
		for (const primitive of map.values()) {
			if (primitive.type !== 'point') for (const id of primitive.getPointIds(sketch)) usedPoints.add(id);
		}
	}

	for (const line of sketch.lines.values()) {
		const layer = textFrameLines.has(line.id) ? null : layerOf(line.lineType);
		const points = resolve(line.p1Id, line.p2Id);
		if (layer && points) addLine(points[0], points[1], layer);
	}
	const centerLayer = layerOf('centerline');
	const strokes = centerLayer ? centerStrokes(sketch) : [];
	for (const [from, to] of strokes) addLine(from, to, centerLayer!);
	for (const circle of sketch.circles.values()) {
		const layer = layerOf(circle.lineType);
		const points = resolve(circle.centerId);
		if (layer && points) addEntity('CIRCLE', 'AcDbCircle', layer, [...point(points[0]), [40, circle.radius * scale]]);
	}
	for (const arc of sketch.arcs.values()) {
		const layer = layerOf(arc.lineType);
		const points = resolve(arc.centerId, arc.startPointId, arc.endPointId);
		if (!layer || !points) continue;
		const [center, start, end] = points;
		const [from, to] = arc.clockwise ? [end, start] : [start, end];
		addEntity('ARC', 'AcDbCircle', layer, [
			...point(center),
			[40, arc.radius * scale],
			[100, 'AcDbArc'],
			[50, toDegrees(center.angleToPoint(from))],
			[51, toDegrees(center.angleToPoint(to))],
		]);
	}
	for (const ellipse of sketch.ellipses.values()) {
		const layer = curveLayer(ellipse.isConstruction);
		const points = resolve(ellipse.centerId, ellipse.majorAxisPointId, ellipse.minorAxisPointId);
		if (layer && points) addEllipse(points, false, layer);
	}
	for (const arc of sketch.ellipticalArcs.values()) {
		const layer = curveLayer(arc.isConstruction);
		const points = resolve(arc.centerId, arc.majorAxisPointId, arc.minorAxisPointId, arc.startPointId, arc.endPointId);
		if (layer && points) addEllipse(points, arc.clockwise, layer);
	}
	for (const spline of sketch.splines.values()) {
		const layer = curveLayer(spline.isConstruction);
		const curve = layer ? spline.toGeoCurve(sketch) : null;
		if (!layer || !curve) continue;
		const { points } = curve;
		if (spline.splineType === 'control' && points.length >= 4) {
			addSpline(points, controlSplineKnots(points.length, spline.knots), !!spline.isClosed, layer);
		} else {
			addBezierChain(curve.bezierSegments as BezierSegment[], !!spline.isClosed, layer);
		}
	}
	for (const text of sketch.texts.values()) {
		const glyphs = getTextContours(text, sketch);
		if (!glyphs) skippedTexts++;
		for (const { contours } of glyphs ?? []) contours.forEach(addContour);
	}
	for (const p of sketch.points.values()) {
		if (!usedPoints.has(p.id)) addEntity('POINT', 'AcDbPoint', '0', point(p));
	}

	const regions = sketch.hatches.length ? findSketchRegions(sketch) : [];
	if (options.engineeringLines !== false) {
		for (const { region, hatch, step } of hatchedRegions(sketch, regions)) {
			addHatch(region, hatch.angle, step);
		}
	}
	if (options.dimensions) addShapes(options.dimensions, DXF_DIMENSION_LAYER);
	if (sheet) {
		addShapes(sheetShapes(sheet), DXF_SHEET_LAYER);
		for (const detail of drawDetails(sketch, sheet, regions)) addShapes(paperShapes(sheet, detail), DXF_DETAIL_LAYER);
	}

	const outer = [...strokes.flat(), ...drawn];
	const bounds = sketch.getBoundingBox() ?? (outer.length ? new AABB(outer[0]) : null);
	for (const point of outer) bounds?.addPoint(point);
	const tags: Tag[] = [
		...section('HEADER', [
			[9, '$ACADVER'],
			[1, 'AC1015'],
			[9, '$DWGCODEPAGE'],
			[3, 'ANSI_1252'],
			[9, '$HANDSEED'],
			[5, handle.toString(16).toUpperCase()],
			[9, '$INSUNITS'],
			[70, unit.code],
			[9, '$MEASUREMENT'],
			[70, unit.metric ? 1 : 0],
			...(bounds ? ([[9, '$EXTMIN'], ...point(bounds.min), [9, '$EXTMAX'], ...point(bounds.max)] satisfies Tag[]) : []),
		]),
		...section('CLASSES', []),
		...section(
			'TABLES',
			writeTables(scale * (sheet ? SHEET_LINE_WIDTH / scaleFactor(sheet.scale) : SVG_EXPORT_STYLE.strokeWidth), !!sheet)
		),
		...section('BLOCKS', [
			...writeSpaceBlock('*Model_Space', MODEL_SPACE, '20', '21', false),
			...writeSpaceBlock('*Paper_Space', PAPER_SPACE, '1C', '1D', true),
		]),
		...section('ENTITIES', entities),
		...section('OBJECTS', [
			[0, 'DICTIONARY'],
			[5, 'C'],
			[330, '0'],
			[100, 'AcDbDictionary'],
			[281, 1],
			[3, 'ACAD_GROUP'],
			[350, 'D'],
			[0, 'DICTIONARY'],
			[5, 'D'],
			[330, 'C'],
			[100, 'AcDbDictionary'],
			[281, 1],
		]),
		[0, 'EOF'],
	];
	return { content: tags.map(([code, value]) => `${code}\r\n${formatValue(code, value)}\r\n`).join(''), skippedTexts };
}

/** Widths that a DXF can have, in hundredths of a millimeter. */
const LINE_WEIGHTS = [
	0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211,
];

function lineWeight(width: number): Tag {
	const wanted = width * 100;
	return [370, LINE_WEIGHTS.reduce((best, w) => (Math.abs(w - wanted) < Math.abs(best - wanted) ? w : best))];
}

/** Text of an entity, in the plain letters that every version of the format has. */
function formatText(text: string): string {
	return (
		text
			.replace(/\p{Cc}/gu, ' ')
			// Both start codes in the text of a DXF.
			.replace(/\^/g, '^ ')
			.replace(/%%/g, '\\U+0025\\U+0025')
			.replace(/[^\x20-\x7e]/g, unit => `\\U+${unit.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`)
	);
}

const toXY = ([x, y]: [x: number, y: number]): XY => ({ x, y });

/** The knots the geometry kernel uses for a control spline: the stored ones, or uniform if there are none. */
function controlSplineKnots(pointCount: number, stored?: readonly number[]): readonly number[] {
	if (stored?.length === pointCount + 4) return stored;
	const spans = pointCount - 3;
	return Array.from({ length: pointCount + 4 }, (_, i) => Math.min(Math.max(i - 3, 0), spans));
}

function section(name: string, content: Tag[]): Tag[] {
	return [[0, 'SECTION'], [2, name], ...content, [0, 'ENDSEC']];
}

function writeTables(dashScale: number, onPaper: boolean): Tag[] {
	const table = (name: string, handle: string, records: Tag[][], extra: Tag[] = []): Tag[] => [
		[0, 'TABLE'],
		[2, name],
		[5, handle],
		[330, '0'],
		[100, 'AcDbSymbolTable'],
		[70, records.length],
		...extra,
		...records.flat(),
		[0, 'ENDTAB'],
	];
	const record = (type: string, handle: string, owner: string, subclass: string, name: string, tags: Tag[]): Tag[] => [
		[0, type],
		[type === 'DIMSTYLE' ? 105 : 5, handle],
		[330, owner],
		[100, 'AcDbSymbolTableRecord'],
		[100, subclass],
		[2, name],
		...tags,
	];
	const linetype = (handle: string, name: string, dash: readonly number[] = []) =>
		record('LTYPE', handle, '5', 'AcDbLinetypeTableRecord', name, [
			[70, 0],
			[3, ''],
			[72, 65],
			[73, dash.length],
			[40, dash.reduce((sum, length) => sum + length, 0) * dashScale],
			...dash.flatMap((length, i): Tag[] => [
				[49, (i % 2 ? -length : length) * dashScale],
				[74, 0],
			]),
		]);
	const layer = (handle: string, name: string, linetypeName = 'Continuous', color = 7) =>
		record('LAYER', handle, '2', 'AcDbLayerTableRecord', name, [
			[70, 0],
			[62, color],
			[6, linetypeName],
			// Off the paper, the program that opens the file decides.
			...(onPaper ? [lineWeight(name === '0' ? SHEET_LINE_WIDTH : SHEET_LINE_WIDTH / 2)] : []),
		]);
	const textStyle = (handle: string, name: string, font: string) =>
		record('STYLE', handle, '3', 'AcDbTextStyleTableRecord', name, [
			[70, 0],
			[40, 0],
			[41, 1],
			[50, 0],
			[71, 0],
			[42, 2.5],
			[3, font],
			[4, ''],
		]);
	return [
		...table('VPORT', '8', []),
		...table('LTYPE', '5', [
			linetype('14', 'ByBlock'),
			linetype('15', 'ByLayer'),
			linetype('16', 'Continuous'),
			...DRAWING_LINE_TYPES.map((type, i) =>
				linetype((0x40 + i).toString(16), DXF_LINETYPES[type], DRAWING_LINE_STYLES[type].dash)
			),
		]),
		...table('LAYER', '2', [
			layer('10', '0'),
			layer('11', DXF_CONSTRUCTION_LAYER, DXF_LINETYPES.hidden, 8),
			layer('17', DXF_TEXT_LAYER),
			layer('18', DXF_DIMENSION_LAYER),
			layer('19', DXF_SHEET_LAYER),
			layer('1E', DXF_HATCH_LAYER),
			layer('22', DXF_DETAIL_LAYER),
			...DRAWING_LINE_TYPES.map((type, i) =>
				layer((0x50 + i).toString(16), DRAWING_LINE_STYLES[type].layer, DXF_LINETYPES[type])
			),
		]),
		...table('STYLE', '3', [textStyle('12', 'Standard', 'txt'), textStyle('1A', DXF_TEXT_STYLE, 'arial.ttf')]),
		...table('VIEW', '6', []),
		...table('UCS', '7', []),
		...table('APPID', '9', [record('APPID', '13', '9', 'AcDbRegAppTableRecord', 'ACAD', [[70, 0]])]),
		...table(
			'DIMSTYLE',
			'A',
			[record('DIMSTYLE', '27', 'A', 'AcDbDimStyleTableRecord', 'Standard', [[70, 0]])],
			[[100, 'AcDbDimStyleTable']]
		),
		...table('BLOCK_RECORD', '1', [
			record('BLOCK_RECORD', MODEL_SPACE, '1', 'AcDbBlockTableRecord', '*Model_Space', [[340, '0']]),
			record('BLOCK_RECORD', PAPER_SPACE, '1', 'AcDbBlockTableRecord', '*Paper_Space', [[340, '0']]),
		]),
	];
}

function writeSpaceBlock(name: string, owner: string, begin: string, end: string, paper: boolean): Tag[] {
	const common = (type: string, handle: string, subclass: string): Tag[] => [
		[0, type],
		[5, handle],
		[330, owner],
		[100, 'AcDbEntity'],
		...(paper ? ([[67, 1]] satisfies Tag[]) : []),
		[8, '0'],
		[100, subclass],
	];
	return [
		...common('BLOCK', begin, 'AcDbBlockBegin'),
		[2, name],
		[70, 0],
		[10, 0],
		[20, 0],
		[30, 0],
		[3, name],
		[1, ''],
		...common('ENDBLK', end, 'AcDbBlockEnd'),
	];
}
