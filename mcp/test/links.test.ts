import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import type { AgentError } from '../../src/automation/protocol';
import { isLocalAddress, LinkAccess } from '../src/links';
import { serveFiles } from './helpers';

const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const local = new LinkAccess({ local: true });

const fails = (promise: Promise<unknown>, code: string, message: RegExp) =>
	assert.rejects(promise, (error: AgentError) => {
		assert.deepEqual([error.code, message.test(error.message)], [code, true], error.message);
		return true;
	});

test('a file is got by its link, through redirects and packed or not', async context => {
	const { base } = await serveFiles(context, {
		'/plate.svg': { body: svg },
		'/packed.svg': { headers: { 'content-encoding': 'gzip' }, body: gzipSync(svg) },
		'/download': { status: 302, headers: { location: '/plate.svg?v=2' } },
	});
	for (const [path, name] of [['plate.svg', 'plate.svg'], ['packed.svg', 'packed.svg'], ['download', 'plate.svg']]) {
		const file = await local.read(`${base}/${path}`, 'drawing');
		assert.deepEqual([file.name, Buffer.from(file.data).toString()], [name, svg], path);
	}
});

test('what does not come is told', async context => {
	const { base } = await serveFiles(context, {
		'/loop': { status: 301, headers: { location: '/loop' } },
		'/page': { body: '<!doctype html><p>Sign in</p>' },
		'/private': { status: 403 },
		'/file': { status: 302, headers: { location: 'file:///etc/hosts' } },
		'/large.svg': { headers: { 'content-encoding': 'gzip' }, body: gzipSync(svg + ' '.repeat(5000)) },
		'/slow.svg': { never: true },
	});
	await fails(local.read(`${base}/loop`, 'drawing'), 'failed', /without an end/);
	await fails(local.read(`${base}/page`, 'drawing'), 'failed', /web page/);
	await fails(local.read(`${base}/none.svg`, 'drawing'), 'not_found', /404/);
	await fails(local.read(`${base}/private`, 'image'), 'failed', /403/);
	await fails(local.read(`${base}/file`, 'drawing'), 'failed', /https:\/\//);
	await fails(local.read('file:///etc/hosts', 'drawing'), 'invalid_request', /https:\/\//);
	await fails(new LinkAccess({ local: true, limit: 1000 }).read(`${base}/large.svg`, 'drawing'), 'failed', /too large/);
	await fails(new LinkAccess({ local: true, timeout: 100 }).read(`${base}/slow.svg`, 'drawing'), 'failed', /took longer/);
	const cancel = new AbortController();
	const reading = local.read(`${base}/slow.svg`, 'drawing', cancel.signal);
	cancel.abort();
	await fails(reading, 'failed', /Cancelled/);
});

test('nothing on this computer or its network is asked unless the user allows it', async context => {
	const { base, asked } = await serveFiles(context, { '/a.svg': { body: svg } });
	const { port } = new URL(base);
	const links = new LinkAccess();
	for (const host of ['127.0.0.1', 'localhost', '[::1]', '2130706433', '0x7f.1', '[::ffff:127.0.0.1]', '0.0.0.0', '192.168.0.1', '10.1.2.3', '169.254.169.254'])
		await fails(links.read(`http://${host}:${port}/a.svg`, 'drawing'), 'not_allowed', /--local-links/);
	assert.deepEqual(asked, []);
	for (const address of ['172.31.0.1', '100.64.0.1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) assert.ok(isLocalAddress(address), address);
	for (const address of ['8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert.ok(!isLocalAddress(address), address);
});
