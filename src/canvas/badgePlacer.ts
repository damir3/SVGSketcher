import { Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import type { Viewport } from './viewport';

/** Smallest distance between badge centers along at least one axis: the badge size plus a gap. */
export const BADGE_SPACING = 20;
const SEARCH_STEP = BADGE_SPACING / 2;
/** Points are drawn over badges and take their clicks. A badge with a point inside its box has to move... */
const POINT_OVERLAP = 9;
/** ...to a spot that also clears the point marker. */
const POINT_CLEARANCE = 13;
/** Rings to search for a spot that covers no sketch point before settling for one that does. */
const PREFERRED_RINGS = 6;
const EPSILON = 1e-6;

class PositionGrid {
	private readonly cells = new Map<string, Vec2[]>();

	add(pos: Vec2): void {
		const key = `${Math.floor(pos.x / BADGE_SPACING)},${Math.floor(pos.y / BADGE_SPACING)}`;
		const cell = this.cells.get(key);
		if (cell) cell.push(pos);
		else this.cells.set(key, [pos]);
	}

	/** Whether a stored position is closer than `distance` on both axes. `distance` is at most one cell. */
	isNear(pos: Vec2, distance: number): boolean {
		const cx = Math.floor(pos.x / BADGE_SPACING);
		const cy = Math.floor(pos.y / BADGE_SPACING);
		const limit = distance - EPSILON;
		for (let x = cx - 1; x <= cx + 1; x++) {
			for (let y = cy - 1; y <= cy + 1; y++) {
				if (this.cells.get(`${x},${y}`)?.some(p => Math.abs(p.x - pos.x) < limit && Math.abs(p.y - pos.y) < limit)) {
					return true;
				}
			}
		}
		return false;
	}
}

/** Offsets on the square ring around a badge, nearest first. Rows to the side come before columns. */
function ringOffsets(ring: number): Vec2[] {
	const offsets: Vec2[] = [];
	for (let x = -ring; x <= ring; x++) {
		for (let y = -ring; y <= ring; y++) {
			if (Math.max(Math.abs(x), Math.abs(y)) === ring) offsets.push(new Vec2(x * SEARCH_STEP, y * SEARCH_STEP));
		}
	}
	return offsets.sort((a, b) => a.lengthSq() - b.lengthSq() || Math.abs(a.y) - Math.abs(b.y) || b.x - a.x || a.y - b.y);
}

/**
 * Keeps the constraint badges of one frame clear of each other and of sketch points. A badge stays
 * where it asked to be if that spot is free, and otherwise moves to the nearest free one.
 */
export class BadgePlacer {
	private readonly badges = new PositionGrid();
	private points?: PositionGrid;
	private readonly sketch: SketchDocument;
	private readonly viewport: Viewport;

	constructor(sketch: SketchDocument, viewport: Viewport) {
		this.sketch = sketch;
		this.viewport = viewport;
	}

	place(desired: Vec2): Vec2 {
		const isFree = !this.badges.isNear(desired, BADGE_SPACING) && !this.getPoints().isNear(desired, POINT_OVERLAP);
		const pos = isFree ? desired.clone() : this.findFree(desired);
		this.badges.add(pos);
		return pos;
	}

	private findFree(desired: Vec2): Vec2 {
		let fallback = this.badges.isNear(desired, BADGE_SPACING) ? undefined : desired.clone();
		// The number of placed badges is finite, so some ring always has a free spot.
		for (let ring = 1; ; ring++) {
			for (const offset of ringOffsets(ring)) {
				const pos = desired.clone().add(offset);
				if (this.badges.isNear(pos, BADGE_SPACING)) continue;
				if (!this.getPoints().isNear(pos, POINT_CLEARANCE)) return pos;
				fallback ??= pos;
			}
			if (fallback && ring >= PREFERRED_RINGS) return fallback;
		}
	}

	private getPoints(): PositionGrid {
		if (!this.points) {
			this.points = new PositionGrid();
			for (const point of this.sketch.points.values()) this.points.add(this.viewport.worldToScreen(point));
		}
		return this.points;
	}
}
