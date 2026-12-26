import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { AgentError } from '../../src/automation/protocol';
import { FileAccess, workingFolder } from '../src/files';

const drawings = ['.svg', '.dxf'];

/** A folder that is allowed, with one beside it that is not. */
async function folders(context: TestContext) {
	const base = realpathSync(mkdtempSync(join(tmpdir(), 'svg-sketcher-files-')));
	context.after(() => rmSync(base, { recursive: true, force: true }));
	const root = join(base, 'models'), other = join(base, 'models-private');
	mkdirSync(root);
	mkdirSync(other);
	writeFileSync(join(root, 'a.svg'), 'inside');
	writeFileSync(join(other, 'b.svg'), 'outside');
	return { base, root, other, files: await FileAccess.to([root]) };
}

const fails = (promise: Promise<unknown>, code: string, message = /./) =>
	assert.rejects(promise, (error: AgentError) => {
		assert.deepEqual([error.code, message.test(error.message)], [code, true], error.message);
		return true;
	});

test('a file is read by any path to it in an allowed folder', async context => {
	const { base, root, files } = await folders(context);
	mkdirSync(join(root, 'sub'));
	symlinkSync(join(root, 'a.svg'), join(root, 'link.svg'));
	symlinkSync(root, join(base, 'alias'));
	for (const path of ['a.svg', './sub/../a.svg', join(root, 'a.svg'), 'link.svg', join(base, 'alias', 'a.svg')]) {
		const { data, path: real } = await files.read(path, drawings);
		assert.deepEqual([data.toString(), real], ['inside', join(root, 'a.svg')], path);
	}
	// A folder may be allowed by a link to it, and is known by its real path.
	assert.deepEqual((await FileAccess.to([join(base, 'alias'), root])).folders, [root]);
});

test('nothing outside the allowed folders is read, whether it is there or not', async context => {
	const { base, root, other, files } = await folders(context);
	symlinkSync(join(other, 'b.svg'), join(root, 'out.svg'));
	symlinkSync(other, join(root, 'folder'));
	for (const path of ['../models-private/b.svg', join(other, 'b.svg'), join(other, 'none.svg'), 'out.svg', 'folder/b.svg', 'folder/none.svg', '~/none.svg', '/none.svg', join(base, 'b.svg')]) {
		await fails(files.read(path, drawings), 'not_allowed', /--root/);
	}
});

test('only model files are read', async context => {
	const { root, files } = await folders(context);
	writeFileSync(join(root, '.env'), 'KEY=1');
	symlinkSync(join(root, '.env'), join(root, 'env.svg'));
	mkdirSync(join(root, 'folder.svg'));
	await fails(files.read('.env', drawings), 'invalid_request', /\.svg or \.dxf/);
	await fails(files.read('env.svg', drawings), 'invalid_request');
	await fails(files.read('folder.svg', drawings), 'invalid_request', /not a file/);
	await fails(files.read('a.svg/b.svg', drawings), 'not_found');
	await fails(new FileAccess([root], 3).read('a.svg', drawings), 'failed', /limit/);
	await assert.rejects(files.read('none.svg', drawings), (error: AgentError) => error.code === 'not_found' && assert.deepEqual(error.details?.filesThere, ['a.svg', 'env.svg', 'folder.svg']) === undefined);
	if (process.platform !== 'win32') {
		execFileSync('mkfifo', [join(root, 'pipe.svg')]);
		await fails(files.read('pipe.svg', drawings), 'invalid_request', /not a file/);
	}
});

test('a file is written whole, and replaces another only when asked', async context => {
	const { root, files } = await folders(context);
	const write = async (path: string, text: string, overwrite = false) => files.write(await files.target(path, drawings, overwrite), Buffer.from(text), overwrite);
	await write('new.svg', 'one');
	await fails(write('new.svg', 'two'), 'file_exists', /overwrite: true/);
	assert.equal(readFileSync(join(root, 'new.svg'), 'utf8'), 'one');
	chmodSync(join(root, 'new.svg'), 0o600);
	linkSync(join(root, 'new.svg'), join(root, 'kept.svg'));
	await write('new.svg', 'two', true);
	assert.equal(readFileSync(join(root, 'new.svg'), 'utf8'), 'two');
	assert.equal(statSync(join(root, 'new.svg')).mode & 0o777, 0o600);
	// The old contents were not written over.
	assert.equal(readFileSync(join(root, 'kept.svg'), 'utf8'), 'one');
	await write('fresh.svg', 'three', true);
	// Something came there after the target was checked.
	const target = await files.target('late.svg', drawings, false);
	writeFileSync(target, 'theirs');
	await fails(files.write(target, Buffer.from('mine'), false), 'file_exists');
	assert.equal(readFileSync(target, 'utf8'), 'theirs');
	assert.deepEqual(readdirSync(root).sort(), ['a.svg', 'fresh.svg', 'kept.svg', 'late.svg', 'new.svg']);
});

test('nothing is written outside the allowed folders or through a link', async context => {
	const { root, other, files } = await folders(context);
	symlinkSync(join(other, 'b.svg'), join(root, 'out.svg'));
	symlinkSync(join(other, 'none.svg'), join(root, 'dangling.svg'));
	symlinkSync(other, join(root, 'folder'));
	mkdirSync(join(root, 'folder.svg'));
	for (const path of ['../c.svg', '../models-private/c.svg', join(other, 'b.svg'), 'folder/c.svg', 'out.svg', 'dangling.svg', 'folder.svg']) {
		await fails(files.target(path, drawings, true), 'not_allowed');
	}
	await fails(files.target('none/c.svg', drawings, true), 'not_found', /no folder/);
	await fails(files.target('c.sh', drawings, true), 'invalid_request');
	assert.deepEqual(readdirSync(other), ['b.svg']);
	assert.equal(readFileSync(join(other, 'b.svg'), 'utf8'), 'outside');
});

test('the folder of the server is allowed only if it is not the home folder or above', async context => {
	const { root, base } = await folders(context);
	assert.deepEqual(await workingFolder(root), [root]);
	assert.deepEqual(await workingFolder(base, root), []);
	for (const folder of ['/', homedir(), join(homedir(), '..')]) assert.deepEqual(await workingFolder(folder), []);
	await fails(new FileAccess([]).read('a.svg', drawings), 'not_allowed', /--root/);
	await assert.rejects(FileAccess.to([join(root, 'none')]));
});
