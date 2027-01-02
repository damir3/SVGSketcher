import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
	AVAILABLE_FONTS,
	findMissingFonts,
	getFontSync,
	getLoadedFont,
	loadFontAsync,
	loadFontFromFile,
	pickFontFace,
	querySystemFonts,
	requestFont,
	setOnFontLoaded,
} from '../src/canvas/fonts.ts';
import { TextTool } from '../src/canvas/tools/primitives/text.ts';
import { renderTextCardHtml, type TextCardData } from '../src/ui/panels/primitives/textPanel.ts';

test('a system font is the family asked for, in the nearest style', () => {
	const face = (family: string, style?: string) => ({ family, style });
	const faces = [
		face('Academy Engraved LET', 'Plain'),
		face('Avenir', 'Bold'),
		face('Comic Sans MS', 'Bold'),
		face('Comic Sans MS', 'Regular'),
		face('Avenir Next', 'Demi Bold'),
		face('Avenir Next', 'Bold Italic'),
		face('Avenir Next', 'Heavy'),
		face('Avenir Next', 'Regular'),
		face('Avenir Next', 'Bold'),
		face('Avenir Next', 'Italic'),
	];
	const style = (family: string, bold = false, italic = false) => pickFontFace(faces, family, bold, italic)?.style;
	assert.equal(style('Comic Sans MS'), 'Regular');
	assert.equal(style('comic sans ms', true), 'Bold');
	assert.equal(style('Comic Sans MS', false, true), 'Regular', 'A family without italics gives its upright face');
	assert.equal(style('Avenir Next'), 'Regular');
	assert.equal(style('Avenir Next', true), 'Bold');
	assert.equal(style('Avenir Next', false, true), 'Italic');
	assert.equal(style('Avenir Next', true, true), 'Bold Italic');
	assert.equal(style('Missing Sans'), undefined, 'Never another family in its place');
});

/** Runs with a browser that has these fonts, and that has let the page read them or not. */
async function withComputerFonts(
	access: { granted: boolean },
	faces: { family: string; style: string; file: string }[],
	run: (asked: () => number) => Promise<void>
): Promise<void> {
	const before = ['window', 'navigator'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	let asked = 0;
	const queryLocalFonts = async () => {
		asked++;
		return faces.map(({ family, style, file }) => ({
			family,
			style,
			blob: async () => new Blob([readFileSync(new URL(`../public/fonts/${file}`, import.meta.url))]),
		}));
	};
	const permissions = { query: async () => ({ state: access.granted ? 'granted' : 'prompt' }) };
	Object.defineProperty(globalThis, 'window', { value: { queryLocalFonts }, configurable: true });
	Object.defineProperty(globalThis, 'navigator', { value: { permissions }, configurable: true });
	try {
		await run(() => asked);
	} finally {
		for (const [key, descriptor] of before) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete (globalThis as Record<string, unknown>)[key];
		}
	}
}

test('only Liberation Sans comes with the app, and it stands in for Arial', async () => {
	assert.deepEqual(
		readdirSync(new URL('../public/fonts/', import.meta.url))
			.filter(name => !name.startsWith('.'))
			.sort(),
		['Liberation-OFL.txt', ...['Bold', 'BoldItalic', 'Italic', 'Regular'].map(style => `LiberationSans-${style}.ttf`)]
	);
	assert.deepEqual(
		AVAILABLE_FONTS.map(({ id }) => id),
		['Arial']
	);
	const bold = await loadFontAsync('Arial', true);
	assert.equal(bold?.getEnglishName('fontFamily'), 'Liberation Sans');
	assert.equal(bold?.getEnglishName('fontSubfamily'), 'Bold');
});

test('another font is never read without the access of the user, and a text asks for it once it is given', async () => {
	const text = { fontFamily: 'Times New Roman', bold: false, italic: false };
	const access = { granted: false };
	const faces = [{ family: 'Times New Roman', style: 'Regular', file: 'LiberationSans-Italic.ttf' }];
	await withComputerFonts(access, faces, async asked => {
		assert.deepEqual(await findMissingFonts([text, { ...text, fontFamily: 'Arial' }]), ['Times New Roman']);
		requestFont('Times New Roman', false, false);
		await new Promise(resolve => setTimeout(resolve));
		assert.equal(asked(), 0, 'The browser would ask the user without a reason that they see');
		assert.equal(getLoadedFont('Times New Roman'), null);
		assert.equal(getFontSync('Times New Roman'), getFontSync('Arial'), 'Meanwhile the font of the app is used');

		access.granted = true;
		const loaded = new Promise<void>(resolve => {
			setOnFontLoaded(() => {
				requestFont('Times New Roman', false, false);
				if (getLoadedFont('Times New Roman')) resolve();
			});
		});
		await querySystemFonts();
		await loaded;
		setOnFontLoaded(null);
		assert.equal(getLoadedFont('Times New Roman')?.getEnglishName('fontSubfamily'), 'Italic');
		assert.deepEqual(await findMissingFonts([text, { ...text, fontFamily: 'No Such Font' }]), ['No Such Font']);
		assert.deepEqual(
			AVAILABLE_FONTS.map(({ id }) => id),
			['Arial', 'Times New Roman']
		);
	});
});

test('a font file is known by the name of its family, whatever the file is called', async () => {
	const data = readFileSync(new URL('../public/fonts/LiberationSans-Regular.ttf', import.meta.url));
	assert.equal((await loadFontFromFile(new File([data], 'download (1).ttf'))).id, 'Liberation Sans');
});

test('the list of fonts shows the font of the text even if it is not here', () => {
	const data = new TextTool() as unknown as TextCardData;
	const chosen = (fontFamily: string) =>
		[...renderTextCardHtml({ ...data, fontFamily }).matchAll(/<option value="([^"]*)" selected>([^<]*)</g)].map(
			([, value, name]) => [value, name]
		);
	assert.deepEqual(chosen('Arial'), [['Arial', 'Liberation Sans (Arial)']]);
	assert.deepEqual(chosen('A "B" <C>'), [['A &quot;B&quot; &lt;C&gt;', 'A &quot;B&quot; &lt;C&gt; (not loaded)']]);
});
