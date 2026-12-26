/** What a link should lead to: a drawing to open, or a picture to put under one. */
export type LinkedFileKind = 'drawing' | 'image';

export interface LinkedFile {
	/** With the extension of what the file is, whatever the link says. */
	name: string;
	data: Uint8Array;
}

const webPage = /^\s*(<\?xml[^>]*>\s*)?<(!doctype\s+html|html)\b/i;
const svgRoot = /<([\w-]+:)?svg[\s>]/i;
const dxfStart = /^[ \t]*0[ \t]*\r?\n[ \t]*SECTION\b/m;
/** Enough to tell what a file is. */
const startSize = 64 * 1024;
const maxNameLength = 100;

/** Reads a link as people paste it. A page of a file on GitHub stands for the file itself. */
export function parseLink(text: string): URL {
	const trimmed = text.trim();
	let url: URL;
	try {
		url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
	} catch {
		throw new Error('This is not a link. It looks like https://example.com/drawing.svg.');
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('A link starts with https:// or http://.');
	if (url.username || url.password) throw new Error('A link with a user name or a password in it is not opened.');
	url.hash = '';
	const github = /^\/([^/]+\/[^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.pathname);
	if (github && /^(www\.)?github\.com$/.test(url.hostname))
		return new URL(`https://raw.githubusercontent.com/${github[1]}/${github[2]}`);
	return url;
}

function drawingType(data: Uint8Array): string | undefined {
	const text = new TextDecoder().decode(data);
	const start = text.slice(0, startSize);
	if (webPage.test(start)) return 'html';
	if (dxfStart.test(start) || start.startsWith('AutoCAD Binary DXF')) return 'dxf';
	return svgRoot.test(text) ? 'svg' : undefined;
}

function imageType(data: Uint8Array): string | undefined {
	const start = String.fromCharCode(...data.subarray(0, 64));
	if (start.startsWith('\x89PNG')) return 'png';
	if (start.startsWith('\xff\xd8\xff')) return 'jpg';
	if (start.startsWith('GIF8')) return 'gif';
	if (start.startsWith('BM')) return 'bmp';
	if (/^RIFF[\s\S]{4}WEBP/.test(start)) return 'webp';
	if (/^[\s\S]{4}ftyp[\s\S]*avi[fs]/.test(start)) return 'avif';
	const type = drawingType(data);
	return type === 'dxf' ? undefined : type;
}

/** The last part of the link, as a name that a file can have. */
function nameOf(url: URL, type: string, kind: LinkedFileKind): string {
	let last = url.pathname.split('/').filter(Boolean).at(-1) ?? '';
	try {
		last = decodeURIComponent(last);
	} catch {
		// It stays as it is in the link.
	}
	const name = last.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
	const [, stem, extension] = /^(.*)\.(svg|dxf|png|jpe?g|gif|webp|bmp|avif)$/i.exec(name) ?? [, name, type];
	const fits = extension!.toLowerCase().replace('jpeg', 'jpg') === type;
	return `${stem!.slice(0, maxNameLength) || kind}.${fits ? extension : type}`;
}

/** Tells by its contents what came from a link: neither the link nor the site can be relied on. */
export function linkedFile(url: URL, data: Uint8Array, kind: LinkedFileKind): LinkedFile {
	const type = kind === 'image' ? imageType(data) : drawingType(data);
	const wanted = kind === 'image' ? 'an image' : 'an SVG or DXF file';
	if (type === 'html') throw new Error(`This link leads to a web page and not to ${wanted}. Use the link of the file.`);
	if (!type) throw new Error(`What this link leads to is not ${wanted}.`);
	return { name: nameOf(url, type, kind), data };
}
