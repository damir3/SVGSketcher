import { getFontSync } from '../canvas/fonts';
import { Vec2, type XY } from '../math/vector';
import type { IConstraint } from '../solver/types';
import type { SketchText } from './primitives/text';
import type { SketchDocument } from './sketch';

/** The corners of a frame in the order that a text keeps them: top left, top right, bottom right, bottom left. */
export type FrameCorners = [XY, XY, XY, XY];
type TextLook = Pick<SketchText, 'text' | 'height' | 'fontFamily' | 'bold' | 'italic' | 'characterSpacing'>;
type TextAlign = Pick<SketchText, 'alignment' | 'verticalAlignment'>;

/** Between a frame and the text at its side, in millimeters. */
export const framePadding = 1;
const lineSpacing = 1.25;

/** Draws the frame that holds a text. It stays a rectangle, and can be moved, turned and resized. */
export function createTextFrame(
	sketch: SketchDocument,
	corners: FrameCorners
): Required<Pick<SketchText, 'rectanglePointIds' | 'rectangleLineIds'>> {
	const points = corners.map(corner => sketch.addPoint(corner).id) as [string, string, string, string];
	const lines = points.map((id, index) => sketch.addLine(id, points[(index + 1) % 4], 'construction').id) as [
		string,
		string,
		string,
		string,
	];
	sketch.addParallelConstraint(lines[0], lines[2]);
	sketch.addParallelConstraint(lines[1], lines[3]);
	sketch.addPerpendicularConstraint(lines[0], lines[1]);
	return { rectanglePointIds: points, rectangleLineIds: lines };
}

/** The size of the frame that a text fills. Without its font, the width is a guess. */
export function textFrameSize({ text, height, fontFamily, bold, italic, characterSpacing }: TextLook): Vec2 {
	const font = getFontSync(fontFamily, bold, italic);
	const lines = text.split(/\r?\n/);
	const widths = lines.map(
		line =>
			(font ? font.getAdvanceWidth(line, height) : line.length * height * 0.6) +
			(line.length * height * characterSpacing) / 100
	);
	return new Vec2(
		Math.max(height, ...widths) + 2 * framePadding,
		lines.length * height * lineSpacing + 2 * framePadding
	);
}

/** What part of the frame, from its bottom left corner, stays in place when its size changes. */
const anchorOf = ({ alignment, verticalAlignment }: TextAlign) =>
	new Vec2(
		alignment === 'left' ? 0 : alignment === 'center' ? 0.5 : 1,
		verticalAlignment === 'bottom' ? 0 : verticalAlignment === 'middle' ? 0.5 : 1
	);

/** The corners of a frame of this size with its text at a place, turned around it by an angle in radians. */
export function frameCorners(at: XY, size: Vec2, align: TextAlign, angle: number): FrameCorners {
	const anchor = anchorOf(align);
	// The text itself starts at the place, not its frame.
	const start = anchor
		.clone()
		.multiply(size)
		.add(new Vec2(1 - 2 * anchor.x, 1 - 2 * anchor.y).multiplyScalar(framePadding));
	return [
		[0, size.y],
		[size.x, size.y],
		[size.x, 0],
		[0, 0],
	].map(([x, y]) => new Vec2(x, y).sub(start).rotateAround(new Vec2(), angle).add(at)) as unknown as FrameCorners;
}

const frameParts = ({ rectanglePointIds, rectangleLineIds }: SketchText): string[] => [
	...(rectanglePointIds ?? []),
	...(rectangleLineIds ?? []),
];

/** Points and lines that only hold a text. */
export const allFrameParts = (sketch: SketchDocument): Set<string> =>
	new Set([...sketch.texts.values()].flatMap(frameParts));

/** Whether a constraint is about the frame of one text and nothing else. */
export function isFrameConstraint(sketch: SketchDocument, { entityIds }: IConstraint): boolean {
	return (
		entityIds.length > 0 &&
		[...sketch.texts.values()].some(text => {
			const parts = frameParts(text);
			return entityIds.every(id => parts.includes(id));
		})
	);
}

/** The degrees of freedom of the frames that nothing ties to the drawing. */
export function looseFrameFreedom(sketch: SketchDocument): number {
	let sum = 0;
	for (const text of sketch.texts.values()) {
		const { rectanglePointIds } = text;
		if (!rectanglePointIds) continue;
		const parts = new Set(frameParts(text));
		const touching = [...sketch.constraints.values()].filter(({ entityIds }) => entityIds.some(id => parts.has(id)));
		if (touching.some(({ entityIds }) => entityIds.some(id => !parts.has(id)))) continue;
		const equations = touching.reduce((total, each) => total + (each.isReference ? 0 : each.getEquationsCount()), 0);
		const parameters = 2 * rectanglePointIds.filter(id => !sketch.getPoint(id)?.fixed).length;
		sum += Math.max(0, parameters - equations);
	}
	return sum;
}

/** Makes the frame larger when the text has outgrown it. One that is tied to the drawing stays as it is. */
export function growTextFrame(sketch: SketchDocument, text: SketchText): void {
	const corners = text.getRectangleCorners(sketch);
	if (!corners || !text.rectanglePointIds) return;
	const parts = new Set(frameParts(text));
	const own = [...sketch.constraints.values()].filter(({ entityIds }) => entityIds.some(id => parts.has(id)));
	if (own.length > 3 || text.rectanglePointIds.some(id => sketch.getPoint(id)?.fixed)) return;
	const [topLeft, topRight, , bottomLeft] = corners;
	const now = new Vec2(topLeft.distanceTo(topRight), topLeft.distanceTo(bottomLeft));
	const needed = textFrameSize(text);
	const size = new Vec2(Math.max(now.x, needed.x), Math.max(now.y, needed.y));
	if (size.x <= now.x + 1e-6 && size.y <= now.y + 1e-6) return;
	const anchor = anchorOf(text);
	const along = topRight.clone().sub(topLeft).divideScalar(now.x);
	const up = topLeft.clone().sub(bottomLeft).divideScalar(now.y);
	const corner = ([x, y]: number[]) =>
		bottomLeft
			.clone()
			.addScaledVector(along, now.x * anchor.x + (x - anchor.x) * size.x)
			.addScaledVector(up, now.y * anchor.y + (y - anchor.y) * size.y);
	const places = [
		[0, 1],
		[1, 1],
		[1, 0],
		[0, 0],
	].map(corner);
	text.rectanglePointIds.forEach((id, index) => sketch.getPoint(id)?.copy(places[index]));
	sketch.solve();
}

/** Removes a text along with its frame. What the drawing uses of the frame stays. */
export function removeText(sketch: SketchDocument, text: SketchText): void {
	const { rectangleLineIds = [], rectanglePointIds = [] } = text;
	sketch.removeEntity(text.id);
	for (const id of rectangleLineIds) if (sketch.lines.has(id)) sketch.removeEntity(id);
	for (const id of rectanglePointIds) if (sketch.points.has(id) && !sketch.isPointUsed(id)) sketch.removeEntity(id);
}
