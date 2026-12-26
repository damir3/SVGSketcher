import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fetchLink } from '../src/model/io/fetchLink';
import { linkedFile, parseLink, type LinkedFileKind } from '../src/model/io/linkedFile';

const bytes = (text: string) => Uint8Array.from(text, letter => letter.charCodeAt(0));
const nameOf = (link: string, content: string, kind: LinkedFileKind) =>
	linkedFile(new URL(link), bytes(content), kind).name;
const svg = '<?xml version="1.0"?><!-- made here --><svg xmlns="http://www.w3.org/2000/svg"/>';
const dxf = '999\r\nA comment\r\n  0\r\nSECTION\r\n  2\r\nENTITIES';
const png = '\x89PNG\r\n\x1a\n';

describe('a link', () => {
	it('is read as people paste it', () => {
		assert.equal(parseLink(' example.com/a b.svg#layer ').href, 'https://example.com/a%20b.svg');
		assert.equal(parseLink('http://example.com/a.svg?v=2').href, 'http://example.com/a.svg?v=2');
		for (const wrong of ['', 'not a link', 'data:image/svg+xml,<svg/>', 'file:///etc/a.svg', 'ftp://example.com/a.svg', 'https://me:secret@example.com/a.svg'])
			assert.throws(() => parseLink(wrong), wrong);
	});

	it('to the page of a file on GitHub leads to the file', () => {
		const raw = 'https://raw.githubusercontent.com/o/r/main/samples/a.svg';
		assert.equal(parseLink('https://github.com/o/r/blob/main/samples/a.svg').href, raw);
		assert.equal(parseLink('https://github.com/o/r/raw/main/samples/a.svg?raw=true').href, raw);
		const other = 'https://github.com.example.com/o/r/blob/main/a.svg';
		assert.equal(parseLink(other).href, other);
	});
});

describe('a file from a link', () => {
	it('is known by its contents and named after the link', () => {
		assert.equal(nameOf('https://example.com/plate.SVG', svg, 'drawing'), 'plate.SVG');
		assert.equal(nameOf('https://example.com/get?id=5', svg, 'drawing'), 'get.svg');
		assert.equal(nameOf('https://example.com/', dxf, 'drawing'), 'drawing.dxf');
		assert.equal(nameOf('https://example.com/plate.svg', dxf, 'drawing'), 'plate.dxf');
		assert.equal(nameOf('https://example.com/%D0%BF%D0%BB%D0%B0%D0%BD.jpeg', '\xff\xd8\xff\xe0', 'image'), 'план.jpeg');
		assert.equal(nameOf('https://example.com/photo.jpg', 'RIFF\0\0\0\0WEBPVP8 ', 'image'), 'photo.webp');
		assert.equal(nameOf('https://example.com/photo', '\0\0\0\x20ftypavif', 'image'), 'photo.avif');
		assert.equal(nameOf('https://example.com/logo', svg, 'image'), 'logo.svg');
	});

	it('gets a name without folders', () => {
		assert.equal(nameOf('https://example.com/a%2F..%5Cb%00.png', png, 'image'), 'a_.._b_.png');
		assert.equal(nameOf('https://example.com/%E0%A4%A.png', png, 'image'), '%E0%A4%A.png');
		assert.ok(nameOf(`https://example.com/${'a'.repeat(500)}.png`, png, 'image').length < 110);
	});

	it('is refused when it is something else', () => {
		assert.throws(() => nameOf('https://example.com/a.svg', '<!DOCTYPE html><svg/>', 'drawing'), /a web page/);
		assert.throws(() => nameOf('https://example.com/a.png', ' <html></html>', 'image'), /a web page/);
		assert.throws(() => nameOf('https://example.com/a.svg', png, 'drawing'), /not an SVG or DXF file/);
		assert.throws(() => nameOf('https://example.com/a.png', dxf, 'image'), /not an image/);
		assert.throws(() => nameOf('https://example.com/a.png', '', 'image'), /not an image/);
	});
});

describe('the page', () => {
	it('gets a file without saying who asks', async t => {
		const fetched = t.mock.method(globalThis, 'fetch', async () => new Response(svg));
		const { name, data } = await fetchLink('https://github.com/o/r/blob/main/a.svg', 'drawing');
		assert.deepEqual([name, new TextDecoder().decode(data)], ['a.svg', svg]);
		const [url, options] = fetched.mock.calls[0].arguments as unknown as [URL, RequestInit];
		assert.equal(url.host, 'raw.githubusercontent.com');
		assert.deepEqual([options.credentials, options.referrerPolicy], ['omit', 'no-referrer']);
	});

	it('says why it could not', async t => {
		const fetched = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 404 }));
		await assert.rejects(fetchLink('example.com/a.svg', 'drawing'), /example\.com .*404/);
		fetched.mock.mockImplementation(async () => {
			throw new TypeError('Failed to fetch');
		});
		await assert.rejects(fetchLink('example.com/a.svg', 'drawing'), /does not let other sites read its files/);
		fetched.mock.mockImplementation(async () => new Response(svg));
		await assert.rejects(fetchLink('example.com/a.svg', 'drawing', undefined, 20), /too large/);
		await assert.rejects(fetchLink('ftp://example.com/a.svg', 'drawing'), /https/);
	});
});
