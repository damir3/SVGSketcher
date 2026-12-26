import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { fileNameField, saveFile, toFileName, writeFile } from '../src/ui/fileSave';

const globals = globalThis as unknown as Record<string, unknown>;
const { document: oldDocument, window: oldWindow } = globals;

function setup(showSaveFilePicker?: (options: { suggestedName: string }) => Promise<unknown>): { download: string }[] {
	const downloads: { download: string }[] = [];
	globals.window = { showSaveFilePicker };
	globals.document = {
		createElement: () => {
			const link = { href: '', download: '', click: () => downloads.push(link) };
			return link;
		},
	};
	return downloads;
}

describe('Saving a file', () => {
	afterEach(() => {
		globals.document = oldDocument;
		globals.window = oldWindow;
	});

	it('makes a file name of the document name', () => {
		assert.equal(toFileName('Untitled', 'svg'), 'Untitled.svg');
		assert.equal(toFileName('Part 1/2: деталь', 'dxf'), 'Part 1_2_ деталь.dxf');
		assert.equal(toFileName(' ', 'svg'), 'Untitled.svg');
		assert.equal(toFileName('plan.SVG', 'svg'), 'plan.svg');
	});

	it('has a field for the name only when the browser does not ask for it', () => {
		setup();
		assert.match(fileNameField(), /name="fileName"/);
		setup(async () => undefined);
		assert.equal(fileNameField(), '');
		// A frame of another site.
		Object.defineProperty(globals.window, 'top', {
			get: () => {
				throw new DOMException('', 'SecurityError');
			},
		});
		assert.match(fileNameField(), /name="fileName"/);
	});

	it('returns the file the user chose, to write to it again', async () => {
		const written: string[] = [];
		const handle = {
			name: 'bracket.svg',
			createWritable: async () => ({ write: async (text: string) => written.push(text), close: async () => {} }),
		} as unknown as FileSystemFileHandle;
		const downloads = setup(async ({ suggestedName }) => {
			assert.equal(suggestedName, 'Untitled.svg');
			return handle;
		});
		assert.deepEqual(await saveFile('<svg/>', 'Untitled.svg', 'image/svg+xml'), { name: 'bracket.svg', handle });
		assert.deepEqual(written, ['<svg/>']);
		await writeFile(handle, '<svg id="2"/>');
		assert.deepEqual(written, ['<svg/>', '<svg id="2"/>']);
		assert.equal(downloads.length, 0);
	});

	it('saves nothing when the user cancels', async () => {
		const downloads = setup(() => Promise.reject(new DOMException('', 'AbortError')));
		assert.equal(await saveFile('', 'a.svg', 'image/svg+xml'), undefined);
		assert.equal(downloads.length, 0);
	});

	it('downloads when the browser cannot ask or may not', async () => {
		for (const picker of [undefined, () => Promise.reject(new DOMException('', 'SecurityError'))]) {
			const downloads = setup(picker);
			assert.deepEqual(await saveFile('', 'a.svg', 'image/svg+xml'), { name: 'a.svg' });
			assert.deepEqual(downloads.map(({ download }) => download), ['a.svg']);
		}
	});
});
