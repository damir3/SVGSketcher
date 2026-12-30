import { pointInside, regionsContainingPoint, type SketchRegion } from '../math/regions';
import type { Vec2 } from '../math/vector';

const boundaryOf = (region: SketchRegion) => region.curveIds.join('\n');

/** The closed region that the user has clicked. Regions are found anew after each change, and this finds it among them. */
export class RegionPick {
	region: SketchRegion | null = null;
	onChange?: () => void;
	private place: Vec2 | null = null;

	/** Takes the region around a place, or none. */
	pick(place: Vec2 | null, regions: readonly SketchRegion[]): void {
		this.set(place && this.around(place, regions), place);
	}

	clear(): void {
		this.set(null, null);
	}

	/** Goes by the curves around it, which may have moved away from where the click was. */
	follow(regions: readonly SketchRegion[]): void {
		if (!this.region || !this.place) return;
		const boundary = boundaryOf(this.region);
		const around = this.around(this.place, regions);
		const same = regions.filter(region => boundaryOf(region) === boundary);
		const region = same.length === 1 ? same[0] : around;
		this.set(region, region === around ? this.place : region && (pointInside(region) ?? region.points[0]));
	}

	private around(place: Vec2, regions: readonly SketchRegion[]): SketchRegion | null {
		return regions[regionsContainingPoint(place, regions).indexOf(true)] ?? null;
	}

	private set(region: SketchRegion | null, place: Vec2 | null): void {
		const changed = region !== this.region;
		this.region = region;
		this.place = region && place;
		if (changed) this.onChange?.();
	}
}
