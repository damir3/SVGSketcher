import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { launch, program, serveFiles } from './helpers';

const built = existsSync(join(dirname(program), 'headless/host.mjs'));
const options = { skip: built ? false : 'The geometry kernel is not built.' };

type Value = Record<string, any>;
const near = (actual: unknown, expected: number, tolerance = 1e-3) =>
	assert.ok(Math.abs(Number(actual) - expected) < tolerance, `${String(actual)} ≠ ${expected}`);

function folderOf(context: TestContext): string {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), 'svg-sketcher-headless-')));
	context.after(() => rmSync(folder, { recursive: true, force: true }));
	return folder;
}

/** Started in the folder of the drawings, so that nothing is found by way of the repository. */
async function start(context: TestContext, folder: string, file?: string) {
	const { client, call } = await launch(context, ['--headless', ...(file ? [file] : []), '--root', folder], folder);
	/** The answer of a call that has to work. */
	const ok = async (name: string, input?: Value): Promise<Value> => {
		const { isError, value } = await call(name, input);
		assert.ok(!isError, JSON.stringify(value));
		return value;
	};
	const edit = async (operations: Value[], label = 'Edit') =>
		ok('edit_sketch', { expectedVersion: (await ok('get_status')).sketch.version, label, operations });
	return { client, call, ok, edit };
}

const plate = [
	{ op: 'set_parameter', name: 'width', expression: 60 },
	{
		op: 'draw',
		geometry: [{ as: 'r', rect: { from: [0, 0], to: ['width', '40'] } }, { as: 'hole', circle: { center: [20, 20], diameter: '12' } }],
	},
];
const plateArea = (width: number) => width * 40 - Math.PI * 36;
const largest = ({ regions }: Value) => Math.max(...regions.map(({ approxArea }: Value) => approxArea));

test('without a browser, a sketch is made, changed, undone, saved and opened again', options, async context => {
	const folder = folderOf(context);
	const { client, call, ok, edit } = await start(context, folder);
	const { tools } = await client.listTools();
	assert.deepEqual(tools.map(({ name }) => name).sort(), [
		'check_sketch', 'describe_commands', 'edit_sketch', 'export_drawing', 'get_sketch', 'get_status', 'measure', 'new_sketch', 'open_file', 'save_copy', 'undo_redo',
	]);
	assert.doesNotMatch(client.getInstructions() ?? '', /screenshot|\btab\b/);
	assert.doesNotMatch(JSON.stringify(tools), /screenshot|\btab\b|needs_user|includeUser/);
	const empty = await ok('get_status');
	assert.deepEqual([empty.headless, empty.sketch.name, empty.sketch.unsavedChanges, empty.folders], [true, 'Untitled Sketch', false, [folder]]);

	near(largest(await edit(plate)), plateArea(60), 1);
	near(largest(await edit([{ op: 'set_parameter', name: 'width', expression: 80 }])), plateArea(80), 1);

	for (const [tool, input] of [['new_sketch', {}], ['open_file', { path: 'plate.svg' }]] as const) {
		if (tool === 'open_file') await ok('export_drawing', { path: 'plate.svg' });
		const { isError, value } = await call(tool, input);
		assert.ok(isError);
		assert.equal(value.error, 'not_allowed');
		assert.match(String(value.message), /save_copy first/);
	}
	const { version } = await ok('save_copy', { path: 'plate.svg', overwrite: true });
	const { sketch } = await ok('get_status');
	assert.deepEqual([sketch.version, sketch.unsavedChanges, sketch.name], [version, false, 'Untitled Sketch']);
	assert.deepEqual((await ok('undo_redo', { direction: 'undo' })).undone, ['Edit']);
	assert.equal((await ok('get_status')).sketch.unsavedChanges, true);
	await ok('undo_redo', { direction: 'redo' });
	assert.equal((await ok('get_status')).sketch.unsavedChanges, false);
	assert.equal((await ok('new_sketch')).sketch.curves, 0);

	const again = await start(context, folder, join(folder, 'plate.svg'));
	const opened = (await again.ok('get_status')).sketch;
	assert.deepEqual([opened.name, opened.unsavedChanges, opened.curves, opened.parameters, opened.degreesOfFreedom], ['plate', false, 5, 1, 2]);
	near(largest(await again.edit([{ op: 'set_parameter', name: 'width', expression: 100 }])), plateArea(100), 1);
});

test('without a browser, drawings of other programs are opened and exported', options, async context => {
	const folder = folderOf(context);
	const { call, ok, edit } = await start(context, folder);
	await edit(plate);
	const { error, message } = (await call('export_drawing', { path: 'plate.svg', dimensions: true })).value;
	assert.equal(error, 'unavailable');
	assert.match(String(message), /in a browser/);
	assert.ok(!existsSync(join(folder, 'plate.svg')));
	// A plain SVG without a size is read as one unit to a millimeter.
	await ok('export_drawing', { path: 'plate.svg', units: 'px' });
	await ok('export_drawing', { path: 'plate.dxf' });
	await ok('save_copy', { path: 'kept.svg' });
	for (const path of ['plate.svg', 'plate.dxf']) {
		const { opened, sketch } = await ok('open_file', { path });
		assert.deepEqual([opened, sketch.name, sketch.unsavedChanges, sketch.dimensions], [path, 'plate', false, 0]);
		near(largest(await ok('get_sketch', { include: ['regions'] })), plateArea(60), 1);
	}

	// The namespaces of Adobe Illustrator are entities, and it nests groups.
	writeFileSync(join(folder, 'ai.svg'), `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
	<!ENTITY ns_svg "http://www.w3.org/2000/svg">
	<!ENTITY size '30'>
]>
<svg xmlns="&ns_svg;" viewBox="0 0 100 100" width="100mm" height="100mm">
	<defs><circle r="5"/></defs><!-- a comment -->
	<g transform="translate(10 20)"><g><rect width="&size;" height="10"/></g><path d="M0 50h20"/></g>
</svg>`);
	assert.equal((await ok('open_file', { path: 'ai.svg' })).sketch.curves, 5);
	near(largest(await ok('get_sketch', { include: ['regions'] })), 300, 0.5);

	const levels = Array.from({ length: 12 }, (_, level) => `<!ENTITY l${level + 1} "${`&l${level};`.repeat(10)}">`);
	const broken = {
		'unclosed.svg': '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h10"></svg>',
		'unknown.svg': '<svg xmlns="http://www.w3.org/2000/svg"><path id="a&nbsp;b" d="M0 0h10"/></svg>',
		'laughs.svg': `<!DOCTYPE svg [<!ENTITY l0 "ha">${levels.join('')}]><svg xmlns="http://www.w3.org/2000/svg"><path id="&l12;" d="M0 0h10"/></svg>`,
		'other.svg': '<html><body/></html>',
	};
	for (const [path, content] of Object.entries(broken)) {
		writeFileSync(join(folder, path), content);
		const { isError, value } = await call('open_file', { path });
		assert.ok(isError, path);
		assert.match(String(value.message), /could not be read/);
	}
	assert.equal((await ok('get_status')).sketch.name, 'ai');
});

test('without a browser, a text has its own font, and a missing one is told', options, async context => {
	const folder = folderOf(context);
	const { ok, edit } = await start(context, folder);
	await edit([{ op: 'draw', geometry: [{ line: { from: [0, 0], to: [60, 0] } }] }]);
	await ok('save_copy', { path: 'line.svg' });
	const [before, json, after] = readFileSync(join(folder, 'line.svg'), 'utf8').split(/<!\[CDATA\[|\]\]>/);

	/** What becomes of a letter on the line in an SVG and in a DXF. */
	const letter = async (name: string, fontFamily: string, bold: boolean) => {
		const data = JSON.parse(json);
		data.snapshot.texts = [{
			type: 'text', id: 'text_900', mode: 'text_on_path', text: 'H', fontFamily, bold, italic: false, height: 10, characterSpacing: 0, placement: 'above',
			fitToPath: false, flipHorizontal: false, flipVertical: false, alignment: 'left', targetPrimitiveId: data.snapshot.lines[0].id, targetPrimitiveType: 'line',
		}];
		writeFileSync(join(folder, `${name}.svg`), `${before}<![CDATA[${JSON.stringify(data)}]]>${after}`);
		await ok('open_file', { path: `${name}.svg` });
		const svg = await ok('export_drawing', { path: `${name}-out.svg` });
		const dxf = await ok('export_drawing', { path: `${name}-out.dxf` });
		return { svg, dxf, drawn: readFileSync(join(folder, `${name}-out.svg`), 'utf8') };
	};
	const regular = await letter('regular', 'Arial', false);
	const bold = await letter('bold', 'Times New Roman', true);
	const missing = await letter('missing', 'No Such Font', false);
	assert.notEqual(regular.drawn, bold.drawn);
	for (const { svg, dxf } of [regular, bold]) assert.deepEqual([svg.fontsReplaced, dxf.textsLeftOut], [undefined, undefined]);
	assert.equal(missing.drawn, regular.drawn);
	assert.deepEqual([missing.svg.fontsReplaced, missing.dxf.textsLeftOut], [['No Such Font'], 1]);
});

test('the file to start with may be anywhere, and one that cannot be opened stops the start', options, async context => {
	const folder = folderOf(context);
	const [inside, outside] = ['inside', 'outside'].map(name => join(folder, name));
	for (const path of [inside, outside]) mkdirSync(path);
	const file = join(outside, 'part.svg');
	writeFileSync(file, '<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/></svg>');
	const { call, ok } = await start(context, inside, file);
	assert.deepEqual([(await ok('get_status')).sketch.name, (await ok('get_status')).sketch.curves], ['part', 1]);
	assert.equal((await call('open_file', { path: file })).value.error, 'not_allowed');

	writeFileSync(join(outside, 'broken.svg'), '<svg');
	const run = (...args: string[]) => {
		const { status, stderr } = spawnSync(process.execPath, [program, ...args], { cwd: inside, encoding: 'utf8', input: '' });
		assert.equal(status, 1);
		return stderr;
	};
	assert.match(run('--headless', join(outside, 'broken.svg')), /broken\.svg could not be read/);
	assert.match(run('--headless', join(outside, 'none.svg')), /none\.svg/);
	assert.match(run('--headless', file, file), /Give one file/);
	assert.match(run(file), /only with --headless/);
});

test('without a browser, texts, captions and leaders are made and saved', options, async context => {
	const folder = folderOf(context);
	const { ok, edit } = await start(context, folder);
	await edit([
		{
			op: 'draw',
			geometry: [
				{ as: 'hole', circle: { center: [0, 0], diameter: '12' } },
				{ as: 'title', text: { text: 'Фланец', at: [0, -30], height: 5, align: 'center' } },
			],
		},
		{ op: 'add_leader', to: 'hole', text: 'Фаска 1×45°', below: '2 места', at: [20, 20] },
		{ op: 'set_text', id: 'title', bold: true },
	]);
	const { dimensions } = await ok('get_sketch', { include: ['dimensions'] });
	await edit([{ op: 'label_dimension', id: dimensions[0].id, before: '6×' }]);
	await ok('save_copy', { path: 'flange.svg' });
	const again = await start(context, folder, join(folder, 'flange.svg'));
	const saved = await again.ok('get_sketch');
	assert.deepEqual([saved.texts[0].text, saved.texts[0].bold], ['Фланец', true]);
	assert.deepEqual([saved.leaders[0].text, saved.leaders[0].below, saved.dimensions[0].before], ['Фаска 1×45°', '2 места', '6×']);
});

test('without a browser, center marks and centerlines are made, saved and exported', options, async context => {
	const folder = folderOf(context);
	const { ok, edit } = await start(context, folder);
	await edit([
		{
			op: 'draw',
			geometry: [
				{ as: 'a', circle: { center: [0, 0], diameter: '12' } },
				{ as: 'b', circle: { center: [40, 0], diameter: '12' } },
			],
		},
		{ op: 'add_center_marks', ids: ['a', 'b'], extend: 2 },
		{ op: 'add_centerline', between: ['a', 'b'], as: 'axis' },
	]);
	await ok('save_copy', { path: 'link.svg' });
	await ok('export_drawing', { path: 'link.dxf' });
	assert.match(readFileSync(join(folder, 'link.dxf'), 'utf8'), /AcDbLine\r/);
	const again = await start(context, folder, join(folder, 'link.svg'));
	const saved = await again.ok('get_sketch');
	assert.equal(saved.centerMarks.length, 2);
	assert.deepEqual(saved.centerlines[0].from, [-9, 0]);
});

test('without a browser, a sketch opens by its link', options, async context => {
	const body = '<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="10mm" viewBox="0 0 10 10"><path d="M0 0L10 0"/></svg>';
	const { base, asked } = await serveFiles(context, { '/line.svg': { body } });
	const folder = folderOf(context);
	const { ok, call } = await start(context, folder, `${base}/line.svg`);
	const { sketch } = await ok('get_status');
	assert.deepEqual([sketch.name, sketch.curves], ['line', 1]);
	// The user named that link. One of the agent stays off this computer, and there is nowhere to show an image.
	assert.equal((await call('open_file', { url: `${base}/line.svg` })).value.error, 'not_allowed');
	const image = { op: 'place_image', url: `${base}/line.svg`, width: 5 };
	assert.equal((await call('edit_sketch', { expectedVersion: sketch.version, label: 'Image', operations: [image] })).value.error, 'unavailable');
	assert.equal(asked.length, 1);
});
