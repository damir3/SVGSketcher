import type { SketchDocument } from '../model/sketch';
import { getGeometryKernel } from '../kernel';
import { getAllGeoCurves, type GeoCurve } from './intersection';
import { AABB } from './aabb';
import { Vec2 } from './vector';
import { getQueryKernel } from './queries';

export interface SketchRegion {
	points: Vec2[];
	holes: Vec2[][];
	area: number;
	path: string;
	/** The curves around it, without those around its holes. */
	curveIds: string[];
}

export function regionsContainingPoint(point: Vec2, regions: readonly SketchRegion[]): boolean[] {
	return getQueryKernel().contains(regions, point);
}
export function pointInRegion(point: Vec2, region: SketchRegion): boolean {
	return regionsContainingPoint(point, [region])[0];
}

/** Heights at which to look for a point inside a region, as parts of its own height. */
const scanLines = [0.5, 0.37, 0.63, 0.21, 0.79, 0.08, 0.92];

/** A point well inside a region, which its centroid need not be. */
export function pointInside(region: SketchRegion): Vec2 | undefined {
	const bounds = AABB.fromPoints(region.points);
	if (!bounds) return;
	let widest = 0;
	let found: Vec2 | undefined;
	for (const part of scanLines) {
		const y = bounds.min.y + (bounds.max.y - bounds.min.y) * part;
		const crossings = [region.points, ...region.holes]
			.flatMap(ring =>
				ring.flatMap((a, index) => {
					const b = ring[(index + 1) % ring.length];
					return a.y > y === b.y > y ? [] : [a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)];
				})
			)
			.sort((a, b) => a - b);
		for (let index = 0; index + 1 < crossings.length; index += 2) {
			const width = crossings[index + 1] - crossings[index];
			const point = new Vec2((crossings[index] + crossings[index + 1]) / 2, y);
			if (width <= widest || !pointInRegion(point, region)) continue;
			widest = width;
			found = point;
		}
		if (found && widest > (bounds.max.x - bounds.min.x) / 4) break;
	}
	return found;
}

/** What an arc cuts off its chord. The arc of an ellipse is that of a unit circle, stretched and turned. */
function arcSegmentArea(chord: Vec2, rx: number, ry: number, rotation: number, large: boolean): number {
	if (!(rx > 0 && ry > 0)) return 0;
	const angle = (-rotation * Math.PI) / 180;
	const along = (chord.x * Math.cos(angle) + chord.y * Math.sin(angle)) / rx;
	const across = (chord.y * Math.cos(angle) - chord.x * Math.sin(angle)) / ry;
	const minor = 2 * Math.asin(Math.min(1, Math.hypot(along, across) / 2));
	const sweep = large ? 2 * Math.PI - minor : minor;
	return (rx * ry * (sweep - Math.sin(sweep))) / 2;
}

/** The area within a ring, by its curves and not by the points along them. */
function ringArea(commands: Float64Array): number {
	const start = new Vec2(commands[1], commands[2]);
	// From the start of the ring, for a small one far from the origin.
	const point = (index: number) => new Vec2(commands[index] - start.x, commands[index + 1] - start.y);
	let at = new Vec2();
	let area = 0;
	for (let i = 3; i < commands.length; ) {
		const tag = commands[i++];
		if (tag === 1) {
			const end = point(i);
			area += at.cross(end) / 2;
			at = end;
			i += 2;
		} else if (tag === 2) {
			const [b, c, end] = [point(i), point(i + 2), point(i + 4)];
			area +=
				(6 * at.cross(b) + 3 * at.cross(c) + at.cross(end) + 3 * b.cross(c) + 3 * b.cross(end) + 6 * c.cross(end)) / 20;
			at = end;
			i += 6;
		} else if (tag === 3) {
			const [rx, ry, rotation, large, clockwise] = commands.subarray(i, i + 5);
			const end = point(i + 5);
			const segment = arcSegmentArea(new Vec2().subVectors(end, at), rx, ry, rotation, large === 1);
			area += at.cross(end) / 2 + (clockwise ? -segment : segment);
			at = end;
			i += 7;
		}
	}
	return Math.abs(area);
}

/** SVG formatting stays in JS; all boundary geometry and topology come from the kernel. */
function formatPath(commands: Float64Array): string {
	const parts: string[] = [];
	let i = 0;
	const point = () => `${commands[i++].toFixed(5)} ${(-commands[i++]).toFixed(5)}`;
	while (i < commands.length) {
		const tag = commands[i++];
		if (tag === 0) parts.push(`M ${point()}`);
		else if (tag === 1) parts.push(`L ${point()}`);
		else if (tag === 2) parts.push(`C ${point()} ${point()} ${point()}`);
		else if (tag === 3) {
			const rx = commands[i++],
				ry = commands[i++],
				rotation = commands[i++],
				large = commands[i++],
				sweep = commands[i++];
			parts.push(`A ${rx.toFixed(5)} ${ry.toFixed(5)} ${rotation.toFixed(5)} ${large} ${sweep} ${point()}`);
		} else parts.push('Z');
	}
	return parts.join(' ');
}

export function findSketchRegions(sketch: SketchDocument): SketchRegion[] {
	return findCurveRegions(getAllGeoCurves(sketch).filter(curve => !curve.isConstruction));
}

export function findCurveRegions(curves: GeoCurve[]): SketchRegion[] {
	const findRegions = getGeometryKernel().findRegions;
	if (!findRegions) throw new Error('Region construction requires the Rust/WASM kernel');
	return findRegions(curves).map(region => ({
		points: region.rings[0].points.map(Vec2.from),
		holes: region.rings.slice(1).map(ring => ring.points.map(Vec2.from)),
		area: region.rings.reduce((rest, { commands }, index) => rest + (index ? -1 : 1) * ringArea(commands), 0),
		path: region.rings.map(ring => formatPath(ring.commands)).join(' '),
		curveIds: [...new Set(region.rings[0].curveIds)].sort(),
	}));
}
