/** The fonts of SVG Sketcher, in place of its module that loads them for a page: here they are files. */
import { existsSync, readFileSync } from 'node:fs';
import { parse, type Font } from 'opentype.js';

// The npm archive ships the Liberation families instead of the editor's desktop fonts.
const files = new Map([
	['arial', ['Arial', 'LiberationSans']],
	['times new roman', ['TimesNewRoman', 'LiberationSerif']],
	['courier new', ['CourierNew', 'LiberationMono']],
]);
const loaded = new Map<string, Font>();

/** Only the three supported families. Unknown families are reported at export. */
export function getLoadedFont(family = 'Arial', bold = false, italic = false): Font | null {
	const names = files.get(family.toLowerCase());
	if (!names) return null;
	const [name, liberation] = names;
	const style = `${bold ? 'Bold' : ''}${italic ? 'Italic' : ''}`;
	const file = `${name}${style && `-${style}`}.ttf`;
	let font = loaded.get(file);
	if (!font) {
		const original = new URL(`./fonts/${file}`, import.meta.url);
		const alternate = new URL(`./fonts/${liberation}-${style || 'Regular'}.ttf`, import.meta.url);
		const { buffer, byteOffset, byteLength } = readFileSync(existsSync(original) ? original : alternate);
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
