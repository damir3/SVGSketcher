import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { AgentError, readConnectionCode, type AgentStatus } from '../../src/automation/protocol';
import { readPairing } from '../src/pairing';
import { FakeTab, launch, pairingFile, serveFiles } from './helpers';

const status: AgentStatus = {
	sketch: {
		name: 'Bracket', version: 'tab-3', unsavedChanges: true, curves: 5, dimensions: 4, parameters: 1, degreesOfFreedom: 0, solver: 'solved',
	},
	tabVisible: false,
};
const changing = ['edit_sketch', 'export_drawing', 'new_sketch', 'open_file', 'save_copy', 'undo_redo'];
const reading = ['check_sketch', 'describe_commands', 'get_sketch', 'get_status', 'measure', 'screenshot'];

test('a client connects a tab with the link and sees the sketch', async context => {
	const file = pairingFile(context);
	const { client, call } = await launch(context, ['--pairing', file]);
	const { tools } = await client.listTools();
	const named = (readOnly: boolean) => tools.filter(({ annotations }) => Boolean(annotations?.readOnlyHint) === readOnly).map(({ name }) => name).sort();
	assert.deepEqual(named(true), reading);
	assert.deepEqual(named(false), changing);

	const before = await call('get_status');
	assert.equal(before.isError, false);
	assert.equal(before.value.connected, false);
	assert.ok(String(before.value.link).startsWith('https://damir3.github.io/SVGSketcher/'));
	const code = readConnectionCode(String(before.value.link));
	assert.ok(code);
	assert.deepEqual(readPairing(file), code);
	assert.equal((await call('screenshot')).value.error, 'not_connected');

	const asked: unknown[] = [];
	const tab = await FakeTab.open(code, (command, params) => {
		asked.push([command, params]);
		return command === 'status' ? status : { data: 'iVBORw0KGgo=', width: 640, height: 480 };
	});
	context.after(() => tab.socket.terminate());
	await tab.welcomed();
	assert.deepEqual((await call('get_status')).value, { connected: true, tabs: 1, ...status, folders: [realpathSync(process.cwd())] });
	const { image, value } = await call('screenshot', { view: 'current', maxSize: 640 });
	assert.deepEqual(image, { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' });
	assert.deepEqual(value, { width: 640, height: 480 });
	assert.deepEqual(asked, [['status', undefined], ['screenshot', { view: 'current', maxSize: 640, dimensions: true, constraints: false, grid: false, images: true }]]);
});

test('what the tools are asked reaches the tab as it was given', async context => {
	const file = pairingFile(context);
	const { client, call } = await launch(context, ['--pairing', file]);
	const asked: unknown[] = [];
	const tab = await FakeTab.open(readPairing(file)!, (command, params) => {
		asked.push([command, params]);
		return { done: command };
	});
	context.after(() => tab.socket.terminate());
	await tab.welcomed();
	const operations = [
		{ op: 'set_parameter', name: 'width', expression: 60 },
		{ op: 'draw', geometry: [{ as: 'r', rect: { from: [0, 0], to: ['width', 40] } }], constraints: [{ distance: 'r.right', expression: 40 }] },
		{ op: 'set_dimension', id: 'Distance-1', expression: 'width / 2' }, { op: 'remove', ids: ['Line-1'] },
		{ op: 'set_line_type', ids: ['r.top'], type: 'centerline' }, { op: 'rename_parameter', name: 'width', to: 'w' }, { op: 'delete_parameter', name: 'w' },
		{ op: 'trim', curve: 'a', at: [1, 2], as: 'left' }, { op: 'break', curve: 'a', at: [1, 2] }, { op: 'extend', curve: 'a', end: 'start', to: 'b' },
		{ op: 'fillet', corners: ['a.end', ['a', 'b']], radius: 'r', as: 'round' }, { op: 'chamfer', corners: [['a', 'b']], distances: [1, 'd'] },
		{ op: 'offset', curves: ['a'], distance: 2, side: 'inside' }, { op: 'offset', curves: ['a'], distance: 2, side: [3, 4], chain: false },
		{ op: 'transform', ids: ['a'], move: [1, 2], rotate: 30, scale: 2, center: 'origin', copy: true }, { op: 'mirror', ids: ['a'], line: 'y' },
		{ op: 'circular_pattern', ids: ['a'], center: [0, 'h'], count: 6, angle: 'turn', symmetric: true, skip: [2] },
		{ op: 'rectangular_pattern', ids: ['a'], first: { count: 2, distance: 'step', along: 'y' }, second: { count: 3, distance: -5 }, skip: [[1, 0]] },
	];
	const edit = { expectedVersion: 'tab-3', label: 'Plate', operations };
	assert.deepEqual((await call('get_sketch', { include: ['curves'], ids: ['Line-1'] })).value, { done: 'sketch' });
	await call('measure', { targets: ['Line-1', [1, 2]] });
	await call('measure', { targets: [{ region: [3, 4] }] });
	await call('describe_commands');
	await call('edit_sketch', edit);
	await call('undo_redo', { direction: 'undo' });
	await call('new_sketch');
	const expected = [
		['sketch', { include: ['curves'], ids: ['Line-1'] }], ['measure', { targets: ['Line-1', [1, 2]] }], ['measure', { targets: [{ region: [3, 4] }] }],
		['describeCommands', undefined], ['edit', { ...edit, dryRun: false }], ['history', { direction: 'undo', steps: 1, includeUser: false }], ['newSketch', undefined],
	];
	assert.deepEqual(asked, expected);

	for (const operation of [{ op: 'explode' }, { op: 'trim', curve: 'a' }, { op: 'offset', curves: ['a'], distance: 1, side: 'up' }, { op: 'remove', id: 'Line-1' }, { op: 'set_line_type', ids: ['a'], type: 'dotted' }]) {
		const wrong = await client.callTool({ name: 'edit_sketch', arguments: { ...edit, operations: [operation] } }).catch(() => ({ isError: true }));
		assert.equal(wrong.isError, true, operation.op);
	}
	assert.equal(asked.length, expected.length, 'What the schema refuses does not reach the tab');
});

test('an error of the tab reaches the client with its code and details', async context => {
	const file = pairingFile(context);
	const { call } = await launch(context, ['--pairing', file]);
	const tab = await FakeTab.open(readPairing(file)!);
	context.after(() => tab.socket.terminate());
	await tab.welcomed();
	const answer = call('get_sketch');
	await tab.until(() => tab.received.length === 2);
	const [, request] = tab.received;
	const { code, message } = new AgentError('version_conflict', 'The sketch changed.');
	tab.send({ type: 'error', id: request.type === 'request' ? request.id : 0, code, message, details: { version: 'tab-4' } });
	const { isError, value } = await answer;
	assert.equal(isError, true);
	assert.deepEqual(value, { error: 'version_conflict', message: 'The sketch changed.', version: 'tab-4' });
});

test('the code survives a restart, and a second server does not take it over', async context => {
	const file = pairingFile(context);
	const first = await launch(context, ['--pairing', file]);
	const { code } = (await first.call('get_status')).value;
	assert.ok(existsSync(file));
	const second = await launch(context, ['--pairing', file]);
	const other = (await second.call('get_status')).value.code;
	assert.notEqual(other, code, 'The port is taken, so the second one has its own');
	await second.client.close();
	await first.client.close();
	const again = await launch(context, ['--pairing', file]);
	assert.equal((await again.call('get_status')).value.code, code);
});

test('files go through the server, in the allowed folders only', async context => {
	const file = pairingFile(context);
	const outside = realpathSync(join(file, '..'));
	const folder = join(outside, 'drawings');
	mkdirSync(folder);
	writeFileSync(join(folder, 'plate.dxf'), '\ufeff0\nSECTION é');
	writeFileSync(join(outside, 'secret.svg'), 'secret');
	const { call } = await launch(context, ['--pairing', file, '--root', folder]);
	assert.equal((await call('open_file', { path: 'plate.dxf' })).value.error, 'not_connected');
	const asked: [string, unknown][] = [];
	const tab = await FakeTab.open(readPairing(file)!, (command, params) => {
		asked.push([command, params]);
		return command === 'openFile' ? { opened: 'plate.dxf' } : { content: '<svg>é</svg>', version: 'tab-4' };
	});
	context.after(() => tab.socket.terminate());
	await tab.welcomed();

	assert.deepEqual((await call('open_file', { path: 'plate.dxf' })).value, { path: join(folder, 'plate.dxf'), opened: 'plate.dxf' });
	const copy = join(folder, 'copy.svg');
	assert.deepEqual((await call('save_copy', { path: copy })).value, { path: copy, bytes: 13, version: 'tab-4' });
	assert.equal(readFileSync(copy, 'utf8'), '<svg>é</svg>');
	assert.equal((await call('export_drawing', { path: 'out.DXF', units: 'in', construction: true })).isError, false);
	assert.equal((await call('export_drawing', { path: 'out.svg', dimensions: true })).isError, false);
	assert.deepEqual(asked, [
		['openFile', { name: 'plate.dxf', content: '0\nSECTION é' }],
		['saveCopy', undefined],
		['exportDrawing', { format: 'dxf', units: 'in', construction: true }],
		['exportDrawing', { format: 'svg', units: 'mm', dimensions: true }],
	]);

	// The tab is not asked for what cannot be written.
	const refusals = [
		await call('save_copy', { path: 'copy.svg' }), await call('save_copy', { path: '../copy.svg' }), await call('save_copy', { path: 'copy.dxf' }),
		await call('export_drawing', { path: 'none/out.svg' }), await call('open_file', { path: join(outside, 'secret.svg') }), await call('open_file', { path: 'lost.svg' }),
	];
	assert.deepEqual(refusals.map(({ value }) => value.error), ['file_exists', 'not_allowed', 'invalid_request', 'not_found', 'not_allowed', 'not_found']);
	assert.deepEqual(refusals[5].value.filesThere, ['copy.svg', 'out.DXF', 'out.svg', 'plate.dxf']);
	assert.equal(asked.length, 4);
	assert.equal((await call('save_copy', { path: 'copy.svg', overwrite: true })).isError, false);
	assert.deepEqual(readdirSync(folder).sort(), ['copy.svg', 'out.DXF', 'out.svg', 'plate.dxf']);
	assert.deepEqual((await call('get_status')).value.folders, [folder]);
});

test('an edit that is only tried comes with its picture', async context => {
	const file = pairingFile(context);
	const { call } = await launch(context, ['--pairing', file]);
	const asked: unknown[] = [];
	const tab = await FakeTab.open(readPairing(file)!, (_command, params) => {
		asked.push(params);
		return { dryRun: true, version: 'tab-3', picture: { data: 'iVBORw0KGgo=', width: 640, height: 480 } };
	});
	context.after(() => tab.socket.terminate());
	await tab.welcomed();
	const edit = { expectedVersion: 'tab-3', label: 'Try', operations: [{ op: 'remove', ids: ['Line-1'] }], dryRun: true };
	const { image, value } = await call('edit_sketch', { ...edit, picture: { maxSize: 640 } });
	assert.deepEqual(image, { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' });
	assert.deepEqual(value, { dryRun: true, version: 'tab-3', picture: { width: 640, height: 480 } });
	await call('edit_sketch', { ...edit, picture: true });
	const picture = { view: 'fit', maxSize: 640, dimensions: true, constraints: false, grid: false, images: true, highlight: true };
	assert.deepEqual(asked, [{ ...edit, picture }, { ...edit, picture: true }]);
});

test('rename passes through with a new name, and without one', async context => {
	const file = pairingFile(context);
	const { call } = await launch(context, ['--pairing', file]);
	const asked: unknown[] = [];
	const tab = await FakeTab.open(readPairing(file)!, (_command, params) => {
		asked.push((params as { operations: unknown }).operations);
		return { version: 'tab-4' };
	});
	context.after(() => tab.socket.terminate());
	await tab.welcomed();
	const operations = [{ op: 'rename', id: 'Line-1', to: 'Нижняя кромка' }, { op: 'rename', id: 'hole' }];
	assert.equal((await call('edit_sketch', { expectedVersion: 'tab-3', label: 'Name', operations })).isError, false);
	assert.deepEqual(asked, [operations]);
});

test('the file of an image goes to the tab with the edit', async context => {
	const file = pairingFile(context);
	const folder = join(realpathSync(join(file, '..')), 'pictures');
	mkdirSync(folder);
	const bytes = Buffer.from([137, 80, 78, 71, 0, 255]);
	writeFileSync(join(folder, 'plan.PNG'), bytes);
	writeFileSync(join(folder, 'notes.txt'), 'private');
	const { call } = await launch(context, ['--pairing', file, '--root', folder]);
	const tab = await FakeTab.open(readPairing(file)!, (_command, params) => ({ operations: (params as { operations: unknown }).operations }));
	context.after(() => tab.socket.terminate());
	await tab.welcomed();
	const edit = (...operations: unknown[]) => call('edit_sketch', { expectedVersion: 'a-1', label: 'Underlay', operations });
	const match = [{ pixel: [0, 0], at: [0, 0] }, { pixel: [100, 0], at: [50, 0] }];
	const sent = { name: 'plan.PNG', data: bytes.toString('base64') };
	assert.deepEqual((await edit({ op: 'place_image', path: 'plan.PNG', match }, { op: 'set_image', id: 'Image-1', opacity: 0.3 })).value, {
		operations: [{ op: 'place_image', match, file: sent }, { op: 'set_image', id: 'Image-1', opacity: 0.3 }],
	});
	const asked = tab.received.length;
	for (const [path, error] of [['notes.txt', 'invalid_request'], ['none.png', 'not_found'], ['../plan.png', 'not_allowed']]) {
		const { isError, value } = await edit({ op: 'place_image', path, width: 5 });
		assert.deepEqual([isError, value.error], [true, error]);
	}
	assert.equal(tab.received.length, asked);
});

test('drawings and images come by a link too', async context => {
	const png = Buffer.from([137, 80, 78, 71, 0, 255]);
	const { base, asked: requests } = await serveFiles(context, { '/plate.svg': { body: '<svg>é</svg>' }, '/plan': { body: png }, '/page': { body: '<html></html>' } });
	const file = pairingFile(context);
	const { call } = await launch(context, ['--pairing', file, '--local-links']);
	const asked: [string, any][] = [];
	const tab = await FakeTab.open(readPairing(file)!, (command, params) => {
		asked.push([command, params]);
		return { done: command };
	});
	context.after(() => tab.socket.terminate());
	await tab.welcomed();
	const edit = (...operations: unknown[]) => call('edit_sketch', { expectedVersion: 'a-1', label: 'Underlay', operations });
	assert.deepEqual((await call('open_file', { url: `${base}/plate.svg` })).value, { url: `${base}/plate.svg`, done: 'openFile' });
	assert.equal((await edit({ op: 'place_image', url: `${base}/plan`, width: 50 }, { op: 'set_image', id: 'Image-1', url: `${base}/plan` })).isError, false);
	const sent = { name: 'plan.png', data: png.toString('base64') };
	assert.deepEqual(asked[0], ['openFile', { name: 'plate.svg', content: '<svg>é</svg>' }]);
	assert.deepEqual(asked[1][1].operations, [{ op: 'place_image', width: 50, file: sent }, { op: 'set_image', id: 'Image-1', file: sent }]);

	const refusals = [
		await call('open_file'), await call('open_file', { path: 'a.svg', url: `${base}/plate.svg` }), await edit({ op: 'place_image', width: 5 }),
		await call('open_file', { url: `${base}/page` }), await call('open_file', { url: `${base}/none` }),
	];
	assert.deepEqual(refusals.map(({ value }) => value.error), ['invalid_request', 'invalid_request', 'invalid_request', 'failed', 'not_found']);
	assert.equal(asked.length, 2);

	const { call: guarded } = await launch(context, ['--pairing', pairingFile(context)]);
	const before = requests.length;
	assert.equal((await guarded('open_file', { url: `${base}/plate.svg` })).value.error, 'not_allowed');
	assert.equal(requests.length, before);
});
