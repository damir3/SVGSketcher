import { getQueryKernel } from '../math/queries';
import { findSketchRegions, pointInRegion, pointInside, type SketchRegion } from '../math/regions';
import { Vec2, type XY } from '../math/vector';
import { scaleFactor } from './sheet';
import type { SketchDocument } from './sketch';

export interface HatchStyle {
	/** Of the lines, in degrees counterclockwise. */
	angle: number;
	/** From one line to the next: millimeters of the paper with a sheet, of the sketch without one. */
	spacing: number;
}

/** Thin lines across a closed region that is cut through. */
export interface Hatch extends HatchStyle {
	/** The curves around the region, by which it is found after they have moved. */
	curveIds: string[];
	/** Inside the region, by which it is found after some of its curves were replaced. */
	place: XY;
}

export const HATCH_STYLE: HatchStyle = { angle: 45, spacing: 3 };
/** More lines than this say nothing, and take long to draw. */
const MAX_LINES = 5000;

export const isHatchAngle = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 360;
export const isHatchSpacing = (value: unknown): value is number =>
	typeof value === 'number' && value >= 0.1 && value <= 1000;

/** Hatches out of a file, without those that make no sense. */
export function readHatches(value: unknown): Hatch[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap(item => {
		const { curveIds, place, angle, spacing } = (item ?? {}) as Partial<Hatch>;
		if (!Array.isArray(curveIds) || !curveIds.every(id => typeof id === 'string')) return [];
		if (!Number.isFinite(place?.x) || !Number.isFinite(place?.y)) return [];
		if (!isHatchAngle(angle) || !isHatchSpacing(spacing)) return [];
		return [{ curveIds: [...curveIds], place: { x: place!.x, y: place!.y }, angle, spacing }];
	});
}

const sameCurves = (region: SketchRegion, hatch: Hatch) =>
	region.curveIds.length === hatch.curveIds.length && region.curveIds.every((id, i) => id === hatch.curveIds[i]);

function findRegion(hatch: Hatch, regions: readonly SketchRegion[]): SketchRegion | undefined {
	const same = regions.filter(region => sameCurves(region, hatch));
	if (same.length === 1) return same[0];
	return regions[getQueryKernel().contains(regions, Vec2.from(hatch.place)).indexOf(true)];
}

export interface HatchedRegion {
	hatch: Hatch;
	region: SketchRegion;
	/** From one line to the next, in the sketch. */
	step: number;
}

/** The regions that are hatched, out of all that there are. */
export function hatchedRegions(
	{ hatches, sheet }: Pick<SketchDocument, 'hatches' | 'sheet'>,
	regions: readonly SketchRegion[]
): HatchedRegion[] {
	const found = new Map<SketchRegion, HatchedRegion>();
	for (const hatch of hatches) {
		const region = findRegion(hatch, regions);
		if (region) found.set(region, { hatch, region, step: hatch.spacing / (sheet ? scaleFactor(sheet.scale) : 1) });
	}
	return [...found.values()];
}

/** Hatches a region, changes its lines, or takes them away, as one step to undo. */
export function setHatch(
	sketch: SketchDocument,
	region: SketchRegion,
	regions: readonly SketchRegion[],
	style: HatchStyle | null
): void {
	const place = pointInside(region);
	if (style && !place) return;
	const others = sketch.hatches.filter(hatch => findRegion(hatch, regions) !== region);
	const added = style && {
		angle: style.angle,
		spacing: style.spacing,
		curveIds: region.curveIds,
		place: { x: place!.x, y: place!.y },
	};
	sketch.setHatches(added ? [...others, added] : others);
}

/** Remembers the regions as they are now, so that they are found after the next change too. */
export function settleHatches(sketch: SketchDocument): void {
	if (!sketch.hatches.length) return;
	const regions = findSketchRegions(sketch);
	sketch.hatches = sketch.hatches.flatMap(hatch => {
		const region = findRegion(hatch, regions);
		// An open contour may be closed again. Without any of its curves there is nothing to wait for.
		if (!region) return hatch.curveIds.some(id => sketch.getPrimitive(id)) ? [hatch] : [];
		if (sameCurves(region, hatch) && pointInRegion(Vec2.from(hatch.place), region)) return [hatch];
		const { x, y } = pointInside(region) ?? hatch.place;
		return [{ ...hatch, curveIds: region.curveIds, place: { x, y } }];
	});
}

/** Lines at an angle across a region, apart from its holes. They go on from one region to another. */
export function hatchLines({ points, holes }: SketchRegion, angle: number, step: number): [Vec2, Vec2][] {
	const along = Vec2.fromPolar(1, (angle * Math.PI) / 180);
	const across = new Vec2(-along.y, along.x);
	const rings = [points, ...holes].map(ring => ring.map(point => ({ u: along.dot(point), v: across.dot(point) })));
	let [low, high] = [Infinity, -Infinity];
	for (const { v } of rings[0]) [low, high] = [Math.min(low, v), Math.max(high, v)];
	if (!(high > low) || !(step > 0)) return [];
	const spacing = step * Math.max(1, Math.ceil((high - low) / step / MAX_LINES));

	const crossings = new Map<number, number[]>();
	for (const ring of rings) {
		ring.forEach((a, index) => {
			const b = ring[(index + 1) % ring.length];
			const [from, to] = a.v < b.v ? [a, b] : [b, a];
			// Each edge has its lower end and not its upper one, so that a line through a corner counts once.
			for (let row = Math.ceil(from.v / spacing); row * spacing < to.v; row++) {
				const u = from.u + ((row * spacing - from.v) / (to.v - from.v)) * (to.u - from.u);
				const all = crossings.get(row);
				if (all) all.push(u);
				else crossings.set(row, [u]);
			}
		});
	}
	return [...crossings].flatMap(([row, all]) => {
		all.sort((a, b) => a - b);
		const at = (u: number) => new Vec2(0, 0).addScaledVector(along, u).addScaledVector(across, row * spacing);
		const lines: [Vec2, Vec2][] = [];
		for (let i = 0; i + 1 < all.length; i += 2) if (all[i + 1] > all[i]) lines.push([at(all[i]), at(all[i + 1])]);
		return lines;
	});
}
