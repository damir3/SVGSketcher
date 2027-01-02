/** The fonts of SVG Sketcher, in place of its module that loads them for a page: here they are files. */
import { readFileSync } from 'node:fs';
import { parse, type Font } from 'opentype.js';

// There is no browser to give the fonts of the computer, so the server brings a free family for each of the usual three.
const files = new Map([
	['arial', 'LiberationSans'],
	['liberation sans', 'LiberationSans'],
	['times new roman', 'LiberationSerif'],
	['courier new', 'LiberationMono'],
]);
const loaded = new Map<string, Font>();

/** Only the families above. Unknown families are reported at export. */
export function getLoadedFont(family = 'Arial', bold = false, italic = false): Font | null {
	const name = files.get(family.toLowerCase());
	if (!name) return null;
	const file = `${name}-${`${bold ? 'Bold' : ''}${italic ? 'Italic' : ''}` || 'Regular'}.ttf`;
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
export function requestFont(): void {}
