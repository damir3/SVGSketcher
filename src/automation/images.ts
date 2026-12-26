import { ORIGIN, Vec2 } from '../math/vector';
import { isValidImage, type SketchImage } from '../model/image';
import type { SketchDocument } from '../model/sketch';
import type { AutomationHost, LoadedImage } from './host';
import { AgentError, type Coordinates, type ImagePlacement, type SketchOperation } from './protocol';
import { round, sizeOf } from './sketchReport';

type PlaceImage = Extract<SketchOperation, { op: 'place_image' }>;
type SetImage = Extract<SketchOperation, { op: 'set_image' }>;
/** The pictures that came with the operations of an edit. */
export type LoadedImages = ReadonlyMap<SketchOperation, LoadedImage>;

/** An underlay is there to draw over. */
const defaultOpacity = 0.5;
const degrees = 180 / Math.PI;

/** Has the pictures of an edit decoded, before anything is done. */
export async function loadImages(
	host: AutomationHost,
	operations: readonly SketchOperation[]
): Promise<Map<SketchOperation, LoadedImage>> {
	const loaded = new Map<SketchOperation, LoadedImage>();
	try {
		for (const operation of operations) {
			if (!('file' in operation) || !operation.file) continue;
			if (!host.loadImage) throw new AgentError('unavailable', 'Images are placed only in a browser.');
			loaded.set(operation, await host.loadImage(operation.file));
		}
		return loaded;
	} catch (error) {
		for (const image of loaded.values()) image.discard();
		throw error;
	}
}

/** Where the image goes when two of its places are to lie on two of the drawing. */
function matched(
	{ match, pixelsOf }: ImagePlacement,
	ratio: number,
	angle: number,
	size: Coordinates | undefined
): { center: Vec2; width: number; note?: string } {
	const pixels = pixelsOf ?? size;
	if (!pixels)
		throw new Error('The size of this image is not known. Give pixelsOf with match, or link its file with path');
	const [[a, toA], [b, toB]] = match!.map(({ pixel, at }): [Vec2, Vec2] => {
		if (pixel[0] < 0 || pixel[1] < 0 || pixel[0] > pixels[0] || pixel[1] > pixels[1])
			throw new Error(`The pixel ${pixel.join(', ')} is not in the image, which has ${pixels.join(' × ')}`);
		// From the middle of the image, in parts of its width, with y up.
		const from = new Vec2(pixel[0] / pixels[0] - 0.5, (0.5 - pixel[1] / pixels[1]) * ratio);
		return [from.rotateAround(ORIGIN, angle / degrees), new Vec2(...at)];
	});
	const [inside, wanted] = [b.clone().sub(a), toB.clone().sub(toA)];
	if (inside.length() < 1e-9 || wanted.length() < 1e-9) throw new Error('match has two different places');
	const width = wanted.length() / inside.length();
	const middle = a.clone().add(b).multiplyScalar(0.5);
	const center = toA.clone().add(toB).multiplyScalar(0.5).addScaledVector(middle, -width);
	const off = center.clone().addScaledVector(a, width).distanceTo(toA);
	if (off <= width / pixels[0]) return { center, width };
	const turn = Math.atan2(inside.x * wanted.y - inside.y * wanted.x, inside.dot(wanted)) * degrees;
	const note =
		`At an angle of ${round(angle)} the two matched places are ${round(off)} mm off each. ` +
		`An angle of ${round(angle + turn)} makes them fit; if the image should not be turned, look again at the pixels, which count from the top left.`;
	return { center, width, note };
}

/** The position and size of an image, from what is asked and what it has now. */
function placed(
	asked: ImagePlacement,
	now: Pick<SketchImage, 'x' | 'y' | 'width' | 'angle'>,
	ratio: number,
	size: Coordinates | undefined
): { place: Pick<SketchImage, 'x' | 'y' | 'width' | 'height' | 'angle'>; note?: string } {
	const { match, pixelsOf, at, width, angle = now.angle } = asked;
	if (match && (at || width !== undefined))
		throw new Error('match gives the place and the size: leave out at and width');
	if (pixelsOf && !match) throw new Error('pixelsOf goes with match');
	const found = match
		? matched(asked, ratio, angle, size)
		: { center: at ? new Vec2(...at) : new Vec2(now.x, now.y), width: width ?? now.width };
	const { x, y } = found.center;
	return {
		place: { x, y, width: found.width, height: found.width * ratio, angle },
		...('note' in found && found.note ? { note: found.note } : {}),
	};
}

function checked(image: SketchImage): SketchImage {
	if (!isValidImage(image)) throw new Error(`${image.fileName} cannot be placed like this`);
	return image;
}

const sourceOf = (fileName: string, { naturalWidth, naturalHeight, objectUrl }: LoadedImage) => ({
	fileName,
	naturalWidth,
	naturalHeight,
	objectUrl,
});

/** Gives what the agent should know of it. */
export function placeImage(sketch: SketchDocument, operation: PlaceImage, loaded: LoadedImage): string | undefined {
	const { file, match, width, opacity = defaultOpacity } = operation;
	if (!match && width === undefined) throw new Error('Say how large the image is, with match or with width');
	const source = sourceOf(file.name, loaded);
	const ratio = source.naturalHeight / source.naturalWidth;
	const { place, note } = placed(operation, { x: 0, y: 0, width: 1, angle: 0 }, ratio, sizeOf(source));
	const { id: _, ...image } = checked({ id: '', ...source, ...place, opacity });
	const { id } = sketch.addImage(image);
	return note && `${id}: ${note}`;
}

export function setImage(sketch: SketchDocument, operation: SetImage, loaded?: LoadedImage): string | undefined {
	const { id, file, opacity } = operation;
	const image = sketch.images.get(id);
	if (!image) throw new Error(`There is no image ${id}`);
	const source = file && loaded ? sourceOf(file.name, loaded) : undefined;
	// The file that was missing goes back to how it was. Another one has a shape of its own.
	const linked = !image.objectUrl && file?.name === image.fileName;
	const ratio = source && !linked ? source.naturalHeight / source.naturalWidth : image.height / image.width;
	const { place, note } = placed(operation, image, ratio, sizeOf(source ?? image));
	const { id: _, ...changed } = checked({ ...image, ...source, ...place, opacity: opacity ?? image.opacity });
	sketch.updateImage(id, changed);
	return note && `${id}: ${note}`;
}

/** Decodes a picture in the page. */
export async function decodeImage({ name, data }: { name: string; data: string }): Promise<LoadedImage> {
	const extension = name.toLowerCase().replace(/^.*\./, '');
	const kinds: Record<string, string> = { jpg: 'jpeg', svg: 'svg+xml' };
	const bytes = Uint8Array.from(atob(data), letter => letter.charCodeAt(0));
	const objectUrl = URL.createObjectURL(new Blob([bytes], { type: `image/${kinds[extension] ?? extension}` }));
	const discard = () => URL.revokeObjectURL(objectUrl);
	const image = new Image();
	image.src = objectUrl;
	try {
		await image.decode();
	} catch {
		discard();
		throw new AgentError('failed', `The browser could not read ${name} as an image. Nothing was changed.`);
	}
	const { naturalWidth, naturalHeight } = image;
	if (naturalWidth && naturalHeight) return { objectUrl, naturalWidth, naturalHeight, discard };
	discard();
	throw new AgentError('failed', `${name} does not say how large it is. Nothing was changed.`);
}
