import { AABB } from '../math/aabb';
import { ORIGIN, Vec2, type XY } from '../math/vector';

export const MIN_IMAGE_SIZE = 1e-6;

export interface SketchImage {
	id: string;
	fileName: string;
	x: number;
	y: number;
	width: number;
	height: number;
	naturalWidth?: number;
	naturalHeight?: number;
	/** Pivot offset from the image midpoint, in source pixels (right and down). */
	pivotX?: number;
	pivotY?: number;
	angle: number;
	opacity: number;
	/** In-session reference retained by Undo. SVG export only stores the file name. */
	objectUrl?: string;
}

export function getImagePivotOffset(image: SketchImage): Vec2 {
	const x = image.naturalWidth ? ((image.pivotX ?? 0) / image.naturalWidth) * image.width : 0;
	const y = image.naturalHeight ? -((image.pivotY ?? 0) / image.naturalHeight) * image.height : 0;
	const radians = ((image.angle % 360) * Math.PI) / 180;
	return new Vec2(x, y).rotateAround(ORIGIN, radians);
}

const radiansOf = ({ angle }: SketchImage) => ((angle % 360) * Math.PI) / 180;

/** A place on the image as parts of its width and height from the middle. It stays when the image is moved or scaled. */
export function toImagePlace(image: SketchImage, world: XY): Vec2 {
	const { x, y } = new Vec2().subVectors(world, image).rotateAround(ORIGIN, -radiansOf(image));
	return new Vec2(x / image.width, y / image.height);
}

export function fromImagePlace(image: SketchImage, place: XY): Vec2 {
	return new Vec2(place.x * image.width, place.y * image.height).rotateAround(ORIGIN, radiansOf(image)).add(image);
}

/** The size and position at which two places on the image are a distance apart. The first one stays where it is. */
export function calibrateImage(
	image: SketchImage,
	[first, second]: readonly [XY, XY],
	distance: number
): Pick<SketchImage, 'x' | 'y' | 'width' | 'height'> | null {
	const fixed = fromImagePlace(image, first);
	const scale = distance / fixed.distanceTo(fromImagePlace(image, second));
	const [width, height] = [image.width * scale, image.height * scale];
	if (!(scale > 0) || !Number.isFinite(width + height) || Math.min(width, height) < MIN_IMAGE_SIZE) return null;
	const { x, y } = fixed.clone().addScaledVector(new Vec2().subVectors(image, fixed), scale);
	return { x, y, width, height };
}

export function getImageBounds(image: SketchImage): AABB {
	const radians = ((image.angle % 360) * Math.PI) / 180;
	const cos = Math.abs(Math.cos(radians));
	const sin = Math.abs(Math.sin(radians));
	const halfWidth = (image.width * cos + image.height * sin) / 2;
	const halfHeight = (image.width * sin + image.height * cos) / 2;
	const halfSize = new Vec2(halfWidth, halfHeight);
	return new AABB(new Vec2().subVectors(image, halfSize)).addPoint(new Vec2().addVectors(image, halfSize));
}

export function isValidImage(image: SketchImage): boolean {
	return (
		!!image &&
		typeof image.id === 'string' &&
		typeof image.fileName === 'string' &&
		image.fileName.length > 0 &&
		!/[\\/]/.test(image.fileName) &&
		image.fileName !== '.' &&
		image.fileName !== '..' &&
		[image.x, image.y, image.width, image.height, image.angle, image.opacity].every(Number.isFinite) &&
		image.width > 0 &&
		image.height > 0 &&
		image.opacity >= 0 &&
		image.opacity <= 1
	);
}
