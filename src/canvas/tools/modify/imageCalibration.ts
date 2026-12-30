import { Vec2 } from '../../../math/vector';
import { fromImagePlace, toImagePlace, type SketchImage } from '../../../model/image';
import { COLORS } from '../../styles';
import { createSvgCircle, createSvgLine } from '../../svg';
import type { ToolMouseEvent, ToolRenderContext } from '../types';

const HIT_RADIUS = 10;
const RING_RADIUS = 9;

/** Two places on an image with a known distance between them, while the user points at them. */
export class ImageCalibration {
	/** What the user has typed as the distance. */
	typed = '';
	/** Parts of the size of the image, so that they stay on it whatever happens to it. */
	private places: Vec2[] = [];
	private dragged: number | null = null;
	private cursor: Vec2 | null = null;

	get pair(): readonly [Vec2, Vec2] | null {
		return this.places.length === 2 ? [this.places[0], this.places[1]] : null;
	}

	get count(): number {
		return this.places.length;
	}

	/** The distance between the two places as the image is now. */
	measure(image: SketchImage): number | null {
		const pair = this.pair;
		return pair && fromImagePlace(image, pair[0]).distanceTo(fromImagePlace(image, pair[1]));
	}

	/** Takes hold of a place, or puts one down when there are not two yet. */
	press(e: ToolMouseEvent, image: SketchImage, zoom: number): void {
		this.cursor = e.world;
		const found = this.placeAt(e.world, image, zoom);
		if (found >= 0) this.dragged = found;
		else if (this.places.length < 2) this.dragged = this.places.push(toImagePlace(image, e.world)) - 1;
	}

	/** Returns whether a place has moved. */
	move(e: ToolMouseEvent, image: SketchImage): boolean {
		this.cursor = e.world;
		if (this.dragged === null) return false;
		const place = toImagePlace(image, e.world);
		// On top of each other they could not be told apart.
		const other = this.places[1 - this.dragged];
		if (other && fromImagePlace(image, other).equals(e.world)) return false;
		this.places[this.dragged] = place;
		return true;
	}

	/** Returns whether a place was let go of. */
	release(): boolean {
		const held = this.dragged !== null;
		this.dragged = null;
		return held;
	}

	cursorAt(e: ToolMouseEvent, image: SketchImage, zoom: number): string {
		return this.dragged === null && this.placeAt(e.world, image, zoom) >= 0 ? 'move' : 'crosshair';
	}

	private placeAt(world: Vec2, image: SketchImage, zoom: number): number {
		const distances = this.places.map(place => fromImagePlace(image, place).distanceTo(world) * zoom);
		const nearest = distances.indexOf(Math.min(...distances));
		return distances[nearest] <= HIT_RADIUS ? nearest : -1;
	}

	render({ viewport, targetGroup }: ToolRenderContext, image: SketchImage): void {
		const points = this.places.map(place => viewport.worldToScreen(fromImagePlace(image, place)));
		const end = points[1] ?? (this.cursor && viewport.worldToScreen(this.cursor));
		// A light line under each one keeps it visible on a dark picture.
		for (const [stroke, width] of [
			[COLORS.background, 4],
			[COLORS.primary, 1.5],
		] as const) {
			const attrs = { stroke, 'stroke-width': width, fill: 'none', 'pointer-events': 'none' };
			if (points[0] && end) createSvgLine(points[0], end, attrs, targetGroup);
			for (const point of points) createSvgCircle(point, RING_RADIUS, attrs, targetGroup);
		}
	}
}
