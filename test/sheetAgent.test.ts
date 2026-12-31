import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCommands } from '../src/automation/commands';
import type { AutomationHost } from '../src/automation/host';
import { AgentError } from '../src/automation/protocol';
import { SketchDocument } from '../src/model/sketch';
import { SketchRevision } from '../src/model/sketchRevision';
import { printMarkup } from '../src/ui/printPage';

function setup(more: Partial<AutomationHost> = {}) {
	const sketch = new SketchDocument();
	const revision = new SketchRevision(sketch);
	const run = createCommands({
		sketch,
		revision,
		name: () => 'Plate',
		busy: () => undefined,
		changed: () => {},
		restore: direction => sketch[direction](),
		newSketch: () => sketch.clear(),
		openFile: () => ({ notes: [] }),
		viewportState: () => undefined,
		...more,
	}) as (command: string, params?: unknown) => Promise<any>;
	const edit = (...operations: unknown[]) =>
		run('edit', { expectedVersion: revision.version, label: 'Test', operations });
	return { sketch, run, edit };
}

const refuses = (code: string, message: RegExp) => (error: unknown) => {
	assert.ok(error instanceof AgentError, String(error));
	assert.equal(error.code, code, error.message);
	assert.match(error.message, message);
	return true;
};
const plate = {
	op: 'draw',
	geometry: [{ as: 'plate', rect: { from: [0, 0], to: ['200', '100'] } }],
};

describe('a sheet set by an agent', () => {
	it('is laid around the drawing, changed in part, and taken away', async () => {
		const { sketch, run, edit } = setup();
		const { sheet } = await edit(plate, { op: 'set_sheet', format: 'A4', fields: { title: 'Plate' } });
		assert.deepEqual([sheet.format, sheet.orientation, sheet.scale, sheet.page], ['A4', 'portrait', '1:2', [210, 297]]);
		assert.equal(sheet.drawingFits, true);
		assert.deepEqual(Object.keys(sheet.fields).sort(), ['date', 'sheet', 'title']);
		assert.deepEqual((await run('sketch', {})).sheet, sheet);

		const { x, y } = sketch.sheet!;
		const written = await edit({ op: 'set_sheet', fields: { material: 'Steel', title: '' } });
		assert.deepEqual([sketch.sheet!.x, sketch.sheet!.y], [x, y], 'text does not move the sheet');
		assert.equal(written.sheet.fields.material, 'Steel');
		assert.equal('title' in written.sheet.fields, false);

		const larger = (await edit({ op: 'set_sheet', format: 'A2', scale: 'auto', orientation: 'landscape' })).sheet;
		assert.equal(larger.scale, '2:1');
		assert.equal(larger.fields.material, 'Steel');
		assert.deepEqual((await edit({ op: 'set_sheet', at: [5, 6] })).sheet.covers[0], [5, 6]);
		assert.equal((await edit({ op: 'set_sheet', scale: '50:1' })).sheet.drawingFits, false);

		assert.equal((await edit({ op: 'set_sheet', remove: true })).sheet, null);
		assert.equal(sketch.sheet, null);
		assert.equal((await run('sketch', {})).sheet, undefined);
		await run('history', { direction: 'undo' });
		assert.equal(sketch.sheet!.scale, '50:1');
	});

	it('says what is wrong with it', async () => {
		const { edit, run } = setup();
		await assert.rejects(edit({ op: 'set_sheet' }), refuses('invalid_operation', /needs format/));
		await assert.rejects(edit({ op: 'set_sheet', format: 'A9' }), refuses('invalid_request', /A4, A3/));
		await assert.rejects(edit({ op: 'set_sheet', format: 'A4', scale: '1:0' }), refuses('invalid_request', /auto, or/));
		await assert.rejects(
			edit({ op: 'set_sheet', format: 'A4', fields: { author: 'Me' } }),
			refuses('invalid_request', /creator/)
		);
		await assert.rejects(edit({ op: 'set_sheet', remove: true }), refuses('invalid_operation', /no sheet/));
		await assert.rejects(run('exportDrawing', { format: 'svg', sheet: true }), refuses('invalid_request', /set_sheet/));
	});

	it('is exported when asked for, with dimensions where they can be drawn', async () => {
		const scales: string[] = [];
		const { edit, run } = setup({
			exportDimensions: () => assert.fail('these are not for paper'),
			paperDimensions: scale => {
				scales.push(scale);
				return undefined;
			},
		});
		await edit(plate, { op: 'set_sheet', format: 'A4' });
		const report = await run('exportDrawing', { format: 'svg', sheet: true });
		assert.match(report.content, /width="210mm" height="297mm"/);
		assert.doesNotMatch(report.content, /<g id="regions"/);
		assert.deepEqual(
			[report.page, report.scale, report.dimensions, report.units],
			[[210, 297], '1:2', true, undefined]
		);
		assert.deepEqual(scales, ['1:2']);
		assert.doesNotMatch((await run('exportDrawing', { format: 'svg' })).content, /<g id="sheet"/);

		const alone = setup();
		await alone.edit(plate, { op: 'set_sheet', format: 'A4' });
		assert.equal((await alone.run('exportDrawing', { format: 'svg', sheet: true })).dimensions, false);
		await assert.rejects(
			alone.run('exportDrawing', { format: 'svg', sheet: true, dimensions: true }),
			refuses('unavailable', /browser/)
		);
	});
});

it('a printed page has the size of the paper and the name of the sketch', () => {
	const page = printMarkup('<?xml version="1.0"?>\n<svg></svg>', { format: 'A3', landscape: true }, 'A & <b>');
	assert.match(page, /@page \{ size: 420mm 297mm; margin: 0; \}/);
	assert.ok(page.includes('<title>A &amp; &lt;b></title>') && page.includes('<body><svg></svg></body>'));
});

it('an agent hatches a region, and hears when there is none', async () => {
	const { edit, sketch } = setup();
	const { regions } = await edit(plate, { op: 'set_hatching', at: [5, 5] });
	assert.deepEqual(regions[0].hatching, { angle: 45, spacing: 3 });
	const next = await edit({ op: 'set_hatching', at: [5, 5], angle: -45 });
	assert.deepEqual(next.regions[0].hatching, { angle: -45, spacing: 3 });
	await assert.rejects(edit({ op: 'set_hatching', at: [500, 5] }), refuses('invalid_operation', /no closed region/));
	await assert.rejects(edit({ op: 'set_hatching', at: [5, 5], spacing: 0 }), refuses('invalid_request', /spacing is/));
	await edit({ op: 'set_hatching', at: [5, 5], remove: true });
	assert.equal(sketch.hatches.length, 0);
});

it('an agent adds symbols, and reads them', async () => {
	const { edit, run } = setup();
	await edit(plate);
	await edit(
		{ op: 'add_datum', to: 'plate.bottom' },
		{ op: 'add_surface_finish', to: 'plate.top', text: 'Ra 3.2', as: 'finish' },
		{ op: 'add_tolerance', to: 'plate.top', kind: 'parallelism', value: '0.1', datums: ['A'], at: [120, 130] }
	);
	const { symbols } = await run('sketch', { include: ['dimensions'] });
	assert.deepEqual(
		symbols.map(({ datum, surfaceFinish, text, tolerance, value, datums }: any) =>
			JSON.stringify({ datum, surfaceFinish, text, tolerance, value, datums })
		),
		[
			'{"datum":"A"}',
			'{"surfaceFinish":"machined","text":"Ra 3.2"}',
			'{"tolerance":"parallelism","value":"0.1","datums":["A"]}',
		]
	);
	assert.deepEqual(symbols[2].label, [120, 130]);
	await assert.rejects(
		edit({ op: 'add_tolerance', to: 'plate.top', kind: 'roundness', value: '1' }),
		refuses('invalid_request', /circularity/)
	);
	await assert.rejects(
		edit({ op: 'add_tolerance', to: 'plate.top', kind: 'flatness', value: '1', datums: ['1'] }),
		refuses('invalid_request', /letters/)
	);
});

it('an agent adds a detail view at a free place, changes it and removes it', async () => {
	const { edit, run } = setup();
	await edit(plate);
	await assert.rejects(
		edit({ op: 'set_detail', center: [0, 0], radius: 5 }),
		refuses('invalid_operation', /set_sheet/)
	);
	await edit({ op: 'set_sheet', format: 'A3' });
	await edit({ op: 'set_detail', center: [0, 0], radius: 5 });
	const read = async () => (await run('sketch', {})).sheet.details;
	const [first] = await read();
	assert.equal(first.letter, 'A');
	const { covers } = (await run('sketch', {})).sheet;
	assert.ok(first.at[0] > covers[0][0] && first.at[0] < covers[1][0]);
	await edit({ op: 'set_detail', letter: 'A', scale: '5:1' }, { op: 'set_sheet', fields: { title: 'Plate' } });
	const [second, ...others] = await read();
	assert.deepEqual([second.scale, second.radius, others.length], ['5:1', 5, 0]);
	await assert.rejects(
		edit({ op: 'set_detail', letter: 'A', radius: 500 }),
		refuses('invalid_operation', /no free place/)
	);
	await edit({ op: 'set_detail', letter: 'A', remove: true });
	assert.equal(await read(), undefined);
});

it('an agent can give a sheet and a detail scales that are not standard', async () => {
	const { edit } = setup();
	const { sheet } = await edit(
		plate,
		{ op: 'set_sheet', format: 'A3', scale: '1:3' },
		{ op: 'set_detail', center: [0, 0], radius: 5, scale: '3:1' }
	);
	assert.deepEqual([sheet.scale, sheet.details[0].scale], ['1:3', '3:1']);
	await assert.rejects(edit({ op: 'set_sheet', scale: '1/3' }), refuses('invalid_request', /such as "1:2"/));
	await assert.rejects(edit({ op: 'set_sheet', scale: 'half' }), refuses('invalid_request', /auto, or a scale/));
});
