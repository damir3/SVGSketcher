/** The fonts of SVG Sketcher, in place of its module that loads them for a page: here they are files. */
import { readFileSync } from 'node:fs';
import { parse, type Font } from 'opentype.js';

const files: Readonly<Record<string, string>> = {
	arial: 'Arial',
	'times new roman': 'TimesNewRoman',
	'courier new': 'CourierNew',
};
const loaded = new Map<string, Font>();

/** The font itself, never another one in its place: null unless it comes with SVG Sketcher. */
export function getLoadedFont(family = 'Arial', bold = false, italic = false): Font | null {
	const name = files[family.toLowerCase()];
	if (!name) return null;
	const style = `${bold ? 'Bold' : ''}${italic ? 'Italic' : ''}`;
	const file = `${name}${style && `-${style}`}.ttf`;
	let font = loaded.get(file);
	if (!font) {
		const { buffer, byteOffset, byteLength } = readFileSync(new URL(`./fonts/${file}`, import.meta.url));
		font = parse(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer);
		loaded.set(file, font);
	}
	return font;
}

/** The font, or Arial for one that is not here. */
export function getFontSync(family = 'Arial', bold = false, italic = false): Font | null {
	return getLoadedFont(family, bold, italic) ?? getLoadedFont('Arial', bold, italic);
}

export const loadFontAsync = async (family?: string, bold?: boolean, italic?: boolean): Promise<Font | null> =>
	getLoadedFont(family, bold, italic);

// The panels of SVG Sketcher come along with its sketches, though nothing shows them.
export const AVAILABLE_FONTS: readonly unknown[] = [];
export const isLocalFontAccessSupported = () => false;
export const querySystemFonts = async (): Promise<never[]> => [];
export const loadFontFromFile = () => Promise.reject(new Error('There is no page to load a font for.'));
export function setOnFontLoaded(): void {}
