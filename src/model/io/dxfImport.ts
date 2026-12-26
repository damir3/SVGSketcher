import { DRAWING_LINE_STYLES } from '../../canvas/styles';
import { clampCubic, nurbsToBezier } from '../../math/nurbs';
import type { BezierSegment } from '../../math/spline';
import { Vec2, type XY } from '../../math/vector';
import { DRAWING_LINE_TYPES, getRoundCurveLineType, type DrawingLineType, type EditableLineType } from '../lineTypes';
import type { SketchDocument } from '../sketch';
import { DXF_CONSTRUCTION_LAYER, DXF_LINETYPES, MILLIMETERS_BY_UNIT_CODE } from './dxfFormat';
import { dxfName, getNumber, getPoints, getText, parseDxf, toNumber, type DxfFile, type DxfRecord } from './dxfParse';

export interface DxfImportResult {
	success: boolean;
	error?: string;
	/** The file does not say which units it is in, so they were taken as millimeters. */
	assumedMillimeters?: boolean;
	/** How many entities of each type were left out. */
	skipped?: Record<string, number>;
	/** How many entities were left out because their layer is off or frozen, or they are invisible. */
	hidden?: number;
}

/** Ends closer than this, in millimeters, become one point, as DXF does not say which curves are connected. */
const JOIN_TOLERANCE = 1e-4;
/** How far, in millimeters, cubics may be from a spline they cannot represent exactly. */
const SPLINE_TOLERANCE = 1e-3;
/** The sine of the angle between two curves that still count as smoothly connected. */
const SMOOTH_TOLERANCE = 1e-4;
const MAX_BLOCK_DEPTH = 16;
const MAX_ENTITIES = 100_000;
const TWO_PI = 2 * Math.PI;

/** Records that only accompany other entities and hold no geometry of their own. */
const SILENT_TYPES = new Set(['SEQEND', 'ATTRIB', 'ATTDEF', 'VIEWPORT', 'EOF']);
/** Entities whose coordinates are in the plane of the entity and not in the plane of the drawing. */
const PLANE_TYPES = new Set(['CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE', 'INSERT']);

/** Maps x, y to a * x + c * y + e, b * x + d * y + f. */
type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

const multiply = (m: Matrix, n: Matrix): Matrix => [
	m[0] * n[0] + m[2] * n[1],
	m[1] * n[0] + m[3] * n[1],
	m[0] * n[2] + m[2] * n[3],
	m[1] * n[2] + m[3] * n[3],
	m[0] * n[4] + m[2] * n[5] + m[4],
	m[1] * n[4] + m[3] * n[5] + m[5],
];
const mapVector = (m: Matrix, { x, y }: XY) => new Vec2(m[0] * x + m[2] * y, m[1] * x + m[3] * y);
const mapPoint = (m: Matrix, p: XY) => mapVector(m, p).add({ x: m[4], y: m[5] });
const MIRROR_X: Matrix = [-1, 0, 0, 1, 0, 0];

interface Style {
	/** The type of the entity, to report it if it cannot be added. */
	type: string;
	matrix: Matrix;
	lineType: EditableLineType;
}

/** What an INSERT passes on to the entities of its block. */
interface Context {
	matrix: Matrix;
	layer: string;
	linetype: string;
	depth: number;
}

function getLinetypeName(name: string): DrawingLineType | undefined {
	const exact = DRAWING_LINE_TYPES.find(type => DXF_LINETYPES[type] === name);
	// AutoCAD has the same patterns in other sizes, such as CENTER2 and HIDDENX2.
	return exact ?? DRAWING_LINE_TYPES.find(type => name.startsWith(DXF_LINETYPES[type])) ?? undefined;
}

function getLineType(layer: string, linetype: string): EditableLineType {
	if (layer === dxfName(DXF_CONSTRUCTION_LAYER)) return 'construction';
	return (
		DRAWING_LINE_TYPES.find(type => layer === dxfName(DRAWING_LINE_STYLES[type].layer)) ??
		getLinetypeName(linetype) ??
		(linetype.startsWith('DASHED') ? 'hidden' : 'solid')
	);
}

class DxfGeometryBuilder {
	readonly skipped: Record<string, number> = {};
	hidden = 0;
	private entityCount = 0;
	private readonly ends = new Map<string, Array<{ id: string; at: Vec2 }>>();

	private readonly sketch: SketchDocument;
	private readonly file: DxfFile;

	constructor(sketch: SketchDocument, file: DxfFile) {
		this.sketch = sketch;
		this.file = file;
	}

	addRecords(records: readonly DxfRecord[], context: Context): void {
		for (let i = 0; i < records.length; i++) {
			const record = records[i];
			const vertices: DxfRecord[] = [];
			if (record.type === 'POLYLINE') while (records[i + 1]?.type === 'VERTEX') vertices.push(records[++i]);
			// Paper space holds the sheets around the drawing.
			if (SILENT_TYPES.has(record.type) || getNumber(record, 67) === 1) continue;
			if (++this.entityCount > MAX_ENTITIES) throw new Error(`The drawing has more than ${MAX_ENTITIES} entities`);
			this.addRecord(record, vertices, context);
		}
	}

	private addRecord(record: DxfRecord, vertices: DxfRecord[], context: Context): void {
		const own = dxfName(getText(record, 8) ?? '0');
		const layer = own === '0' ? context.layer : own;
		const settings = this.file.layers.get(layer);
		if (settings?.visible === false || getNumber(record, 60) === 1) {
			this.hidden++;
			return;
		}
		let linetype = dxfName(getText(record, 6) ?? 'BYLAYER');
		if (linetype === 'BYBLOCK') linetype = context.linetype;
		if (linetype === 'BYLAYER') linetype = settings?.linetype ?? '';

		let { matrix } = context;
		const is3dPolyline = record.type === 'POLYLINE' && (getNumber(record, 70) & 8) !== 0;
		if (PLANE_TYPES.has(record.type) && !is3dPolyline) {
			const normal = new Vec2(getNumber(record, 210), getNumber(record, 220));
			if (normal.length() > 1e-6) return this.skip(record);
			if (getNumber(record, 230, 1) < 0) matrix = multiply(matrix, MIRROR_X);
		}
		const style: Style = { type: record.type, matrix, lineType: getLineType(layer, linetype) };
		switch (record.type) {
			case 'LINE':
				this.addPolyline([getPoints(record, 10)[0], getPoints(record, 11)[0]], [], false, style);
				break;
			case 'POINT':
				this.sketch.addPoint(mapPoint(matrix, this.getCenter(record)));
				break;
			case 'CIRCLE':
			case 'ARC':
				this.addCircle(record, style);
				break;
			case 'ELLIPSE':
				this.addEllipseRecord(record, style);
				break;
			case 'LWPOLYLINE':
				this.addLightPolyline(record, style);
				break;
			case 'POLYLINE':
				this.addHeavyPolyline(record, vertices, style);
				break;
			case 'SPLINE':
				this.addSpline(record, style);
				break;
			case 'INSERT':
				this.addInsert(record, { ...context, matrix, layer, linetype });
				break;
			default:
				this.skip(record);
		}
	}

	private skip({ type }: { type: string }): void {
		this.skipped[type] = (this.skipped[type] ?? 0) + 1;
	}

	private getCenter(record: DxfRecord): XY {
		return { x: getNumber(record, 10), y: getNumber(record, 20) };
	}

	/** The point where a curve ends, shared with the other curves that end there. */
	private getEnd(at: Vec2): string {
		const cellX = Math.round(at.x / JOIN_TOLERANCE);
		const cellY = Math.round(at.y / JOIN_TOLERANCE);
		for (let x = cellX - 1; x <= cellX + 1; x++) {
			for (let y = cellY - 1; y <= cellY + 1; y++) {
				const near = this.ends.get(`${x},${y}`)?.find(end => end.at.distanceTo(at) <= JOIN_TOLERANCE);
				if (near) return near.id;
			}
		}
		const { id } = this.sketch.addPoint(at);
		const key = `${cellX},${cellY}`;
		const cell = this.ends.get(key);
		if (cell) cell.push({ id, at });
		else this.ends.set(key, [{ id, at }]);
		return id;
	}

	private addLine(from: Vec2, to: Vec2, lineType: EditableLineType): void {
		const start = this.getEnd(from);
		const end = this.getEnd(to);
		if (start !== end) this.sketch.addLine(start, end, lineType);
	}

	/**
	 * Adds the curve center + u * cos(t) + v * sin(t) over `sweep` radians from `start`. A circle that a block scales
	 * unevenly becomes an ellipse here.
	 */
	private addConic(center: XY, u: XY, v: XY, start: number, sweep: number, style: Style): void {
		const { matrix, lineType } = style;
		const c = mapPoint(matrix, center);
		const mappedU = mapVector(matrix, u);
		const mappedV = mapVector(matrix, v);
		const at = (t: number) => c.clone().addScaledVector(mappedU, Math.cos(t)).addScaledVector(mappedV, Math.sin(t));

		const angle = 0.5 * Math.atan2(2 * mappedU.dot(mappedV), mappedU.lengthSq() - mappedV.lengthSq());
		const major = at(angle);
		const minor = at(angle + Math.PI / 2);
		const majorRadius = c.distanceTo(major);
		const minorRadius = c.distanceTo(minor);
		if (majorRadius <= JOIN_TOLERANCE) return;
		if (minorRadius <= JOIN_TOLERANCE) return this.skip(style);

		let ends: [string, string] | null = null;
		if (sweep < TWO_PI - 1e-9) {
			ends = [this.getEnd(at(start)), this.getEnd(at(start + sweep))];
			if (ends[0] === ends[1]) {
				// Shorter than the tolerance, or a full turn but for a gap shorter than that.
				if (sweep < Math.PI) return;
				ends = null;
			}
		}
		const clockwise = mappedU.cross(mappedV) < 0;
		const centerId = this.sketch.addPoint(c).id;
		if (majorRadius - minorRadius <= 1e-9 * majorRadius) {
			const roundType = getRoundCurveLineType(lineType);
			if (ends) this.sketch.addArc(centerId, ...ends, majorRadius, clockwise, roundType);
			else this.sketch.addCircle(centerId, majorRadius, roundType);
			return;
		}
		const majorId = this.sketch.addPoint(major).id;
		const minorId = this.sketch.addPoint(minor).id;
		const isConstruction = lineType !== 'solid';
		if (ends) this.sketch.addEllipticalArc(centerId, majorId, minorId, ...ends, clockwise, isConstruction);
		else this.sketch.addEllipse(centerId, majorId, minorId, isConstruction);
	}

	private addCircle(record: DxfRecord, style: Style): void {
		const radius = getNumber(record, 40);
		if (radius <= 0) return this.skip(record);
		let start = 0;
		let sweep = 360;
		if (record.type === 'ARC') {
			start = getNumber(record, 50);
			sweep = (((getNumber(record, 51) - start) % 360) + 360) % 360 || 360;
		}
		const toRadians = Math.PI / 180;
		this.addConic(
			this.getCenter(record),
			{ x: radius, y: 0 },
			{ x: 0, y: radius },
			start * toRadians,
			sweep * toRadians,
			style
		);
	}

	private addEllipseRecord(record: DxfRecord, style: Style): void {
		const tilt = Math.hypot(getNumber(record, 210), getNumber(record, 220));
		const major = getPoints(record, 11)[0];
		const ratio = Math.abs(getNumber(record, 40, 1));
		if (tilt > 1e-6 || !major || !ratio) return this.skip(record);
		const side = getNumber(record, 230, 1) < 0 ? -ratio : ratio;
		const start = getNumber(record, 41);
		const sweep = (((getNumber(record, 42, TWO_PI) - start) % TWO_PI) + TWO_PI) % TWO_PI;
		this.addConic(
			this.getCenter(record),
			major,
			{ x: -major.y * side, y: major.x * side },
			start,
			sweep < 1e-9 ? TWO_PI : sweep,
			style
		);
	}

	private addLightPolyline(record: DxfRecord, style: Style): void {
		const bulges: number[] = [];
		let count = 0;
		for (const [code, value] of record.tags) {
			if (code === 10) count++;
			else if (code === 42 && count) bulges[count - 1] = toNumber(value);
		}
		this.addPolyline(getPoints(record, 10), bulges, (getNumber(record, 70) & 1) !== 0, style);
	}

	private addHeavyPolyline(record: DxfRecord, vertices: DxfRecord[], style: Style): void {
		const flags = getNumber(record, 70);
		// Meshes use the same entity.
		if (flags & (16 | 64)) return this.skip(record);
		// The frame of a smoothed polyline is stored next to the smooth vertices.
		const shown = vertices.filter(vertex => !(getNumber(vertex, 70) & 16));
		this.addPolyline(
			shown.map(vertex => this.getCenter(vertex)),
			shown.map(vertex => getNumber(vertex, 42)),
			(flags & 1) !== 0,
			style
		);
	}

	private addPolyline(points: Array<XY | undefined>, bulges: number[], closed: boolean, style: Style): void {
		const count = closed ? points.length : points.length - 1;
		for (let i = 0; i < count; i++) {
			const from = points[i];
			const to = points[(i + 1) % points.length];
			if (!from || !to) continue;
			const bulge = bulges[i] ?? 0;
			if (Math.abs(bulge) < 1e-9) {
				this.addLine(mapPoint(style.matrix, from), mapPoint(style.matrix, to), style.lineType);
				continue;
			}
			// The bulge is the tangent of a quarter of the angle, positive for a counterclockwise arc.
			const offset = (1 - bulge * bulge) / (4 * bulge);
			const center = {
				x: (from.x + to.x) / 2 - (to.y - from.y) * offset,
				y: (from.y + to.y) / 2 + (to.x - from.x) * offset,
			};
			const u = new Vec2().subVectors(from, center);
			const v = u.clone().perpendicular().multiplyScalar(Math.sign(bulge));
			this.addConic(center, u, v, 0, 4 * Math.atan(Math.abs(bulge)), style);
		}
	}

	private addInsert(record: DxfRecord, context: Context): void {
		const block = this.file.blocks.get(dxfName(getText(record, 2) ?? ''));
		if (!block || context.depth >= MAX_BLOCK_DEPTH) return this.skip(record);
		const scaleX = getNumber(record, 41, 1);
		const scaleY = getNumber(record, 42, 1);
		const angle = (getNumber(record, 50) * Math.PI) / 180;
		const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
		const { x, y } = this.getCenter(record);
		const columns = Math.max(1, getNumber(record, 70, 1));
		const rows = Math.max(1, getNumber(record, 71, 1));
		for (let row = 0; row < rows; row++) {
			for (let column = 0; column < columns; column++) {
				// Counted here as well, so that a huge array of an empty block ends too.
				if (++this.entityCount > MAX_ENTITIES) throw new Error(`The drawing has more than ${MAX_ENTITIES} entities`);
				const right = column * getNumber(record, 44);
				const up = row * getNumber(record, 45);
				const place: Matrix = [cos, sin, -sin, cos, x + cos * right - sin * up, y + sin * right + cos * up];
				const fromBase: Matrix = [scaleX, 0, 0, scaleY, -scaleX * block.x, -scaleY * block.y];
				this.addRecords(block.entities, {
					...context,
					matrix: multiply(context.matrix, multiply(place, fromBase)),
					depth: context.depth + 1,
				});
			}
		}
	}

	private addSpline(record: DxfRecord, { matrix, lineType }: Style): void {
		const isConstruction = lineType !== 'solid';
		const points = getPoints(record, 10).map(p => mapPoint(matrix, p));
		const numbers = (code: number) => record.tags.flatMap(([c, value]) => (c === code ? [toNumber(value)] : []));
		if (!points.length) {
			const fitIds = getPoints(record, 11).map(p => this.getEnd(mapPoint(matrix, p)));
			const ids = fitIds.filter((id, i) => id !== fitIds[i - 1]);
			if (ids.length < 2) return this.skip(record);
			const closed = ids.length > 2 && ((getNumber(record, 70) & 1) !== 0 || ids[0] === ids[ids.length - 1]);
			this.sketch.addFitSpline(ids, undefined, isConstruction, undefined, closed);
			return;
		}
		const degree = getNumber(record, 71, 3);
		const knots = numbers(40);
		const weights = numbers(41);
		const isRational = weights.length > 0 && weights.some(w => w !== weights[0]);
		// Periodic splines, and others whose ends are between their control points, get control points at the ends.
		const cubic = degree === 3 && !isRational ? clampCubic(points, knots) : null;
		if (cubic && isControlSpline(cubic.points.length, cubic.knots)) {
			const last = cubic.points.length - 1;
			const ids = cubic.points.map((p, i) => (i === 0 || i === last ? this.getEnd(p) : this.sketch.addPoint(p).id));
			// A periodic spline is closed too, though not every program sets both flags.
			const closed = (getNumber(record, 70) & 3) !== 0;
			this.sketch.addControlSpline(ids, isConstruction, undefined, closed, cubic.knots);
			return;
		}
		let segments: BezierSegment[];
		try {
			segments = nurbsToBezier({ degree, points, knots, weights: isRational ? weights : undefined }, SPLINE_TOLERANCE);
		} catch {
			return this.skip(record);
		}
		if (degree === 1) {
			for (const [from, , , to] of segments) this.addLine(from, to, lineType);
			return;
		}
		this.addBezierChain(segments, isConstruction);
	}

	/** Adds a fit spline for each smooth part, as the handles of a fit point always lie on one line. */
	private addBezierChain(segments: BezierSegment[], isConstruction: boolean): void {
		const parts: BezierSegment[][] = [];
		for (const segment of segments) {
			const size = Math.max(...segment.slice(1).map(p => p.distanceTo(segment[0])));
			if (size <= JOIN_TOLERANCE) continue;
			const part = parts.at(-1);
			if (part && isSmoothJoin(part[part.length - 1], segment)) part.push(segment);
			else parts.push([segment]);
		}
		for (const part of parts) {
			const first = part[0];
			const last = part[part.length - 1];
			const startId = this.getEnd(first[0]);
			const endId = this.getEnd(last[3]);
			const closed = startId === endId && part.length > 1 && isSmoothJoin(last, first);
			const ids = [startId, ...part.slice(1).map(segment => this.sketch.addPoint(segment[0]).id), endId];
			const mirrored = (p: Vec2, handle: Vec2) => p.clone().multiplyScalar(2).sub(handle);
			const handles = part.map((segment, i) => {
				const previous = i ? part[i - 1] : closed ? last : null;
				return { h1: previous ? previous[2] : mirrored(segment[0], segment[1]), h2: segment[1] };
			});
			handles.push({ h1: last[2], h2: mirrored(last[3], last[2]) });
			this.sketch.addFitSpline(ids, undefined, isConstruction, undefined, closed, handles);
		}
	}
}

/** Whether the geometry kernel can use the knots of a cubic spline as they are. */
function isControlSpline(pointCount: number, knots: readonly number[]): boolean {
	if (pointCount < 4 || knots.length !== pointCount + 4) return false;
	const start = knots[0];
	const end = knots[knots.length - 1];
	if (!(start < end) || knots[3] !== start || knots[knots.length - 4] !== end) return false;
	const inner = knots.slice(4, -4);
	return inner.every(
		(knot, i) =>
			knot > start &&
			knot < end &&
			(i === 0 || knot >= inner[i - 1]) &&
			// Three equal knots let the curve have a corner. A chain of cubics is easier to edit there.
			(i < 2 || knot !== inner[i - 2])
	);
}

function isSmoothJoin(before: BezierSegment, after: BezierSegment): boolean {
	if (before[3].distanceTo(after[0]) > JOIN_TOLERANCE) return false;
	const arriving = new Vec2().subVectors(before[3], before[2]);
	const leaving = new Vec2().subVectors(after[1], after[0]);
	const lengths = arriving.length() * leaving.length();
	return (
		lengths > 1e-18 && arriving.dot(leaving) > 0 && Math.abs(arriving.cross(leaving)) <= SMOOTH_TOLERANCE * lengths
	);
}

/** Replaces the sketch with the geometry of a DXF. One Undo brings the old sketch back. */
export function importSketchFromDXF(sketch: SketchDocument, content: string): DxfImportResult {
	let file: DxfFile;
	try {
		file = parseDxf(content);
	} catch (err) {
		return { success: false, error: err instanceof Error ? err.message : 'Failed to read DXF' };
	}
	const millimeters = MILLIMETERS_BY_UNIT_CODE[file.unitCode];
	const scale = millimeters ?? 1;
	const builder = new DxfGeometryBuilder(sketch, file);
	const report = () => ({ skipped: builder.skipped, hidden: builder.hidden });

	sketch.beginTransaction();
	try {
		sketch.withDeferredSolve(() => {
			sketch.clear();
			builder.addRecords(file.entities, {
				matrix: [scale, 0, 0, scale, 0, 0],
				layer: '0',
				linetype: '',
				depth: 0,
			});
		});
		if (!sketch.points.size) {
			sketch.rollbackTransaction();
			return { success: false, error: 'DXF contains no supported geometry', ...report() };
		}
		sketch.commitTransaction();
		return { success: true, assumedMillimeters: millimeters === undefined, ...report() };
	} catch (err) {
		sketch.rollbackTransaction();
		return { success: false, error: err instanceof Error ? err.message : 'Failed to import DXF geometry' };
	}
}
