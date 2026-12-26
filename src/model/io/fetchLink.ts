import { linkedFile, parseLink, type LinkedFile, type LinkedFileKind } from './linkedFile';

const maxSize = 64 * 1024 ** 2;

async function readBody(response: Response, limit: number): Promise<Uint8Array> {
	const tooLarge = () => new Error(`The file is too large. The limit is ${Math.floor(limit / 1024 ** 2)} MB.`);
	if (Number(response.headers.get('content-length')) > limit) throw tooLarge();
	const parts: Uint8Array[] = [];
	let size = 0;
	const reader = response.body?.getReader();
	while (reader) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > limit) {
			void reader.cancel();
			throw tooLarge();
		}
		parts.push(value);
	}
	const data = new Uint8Array(size);
	let at = 0;
	for (const part of parts) {
		data.set(part, at);
		at += part.length;
	}
	return data;
}

/** Gets a file from the web into the page, as far as its site lets other sites read it. */
export async function fetchLink(
	link: string,
	kind: LinkedFileKind,
	signal?: AbortSignal,
	limit = maxSize
): Promise<LinkedFile> {
	const url = parseLink(link);
	let response: Response;
	try {
		response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
	} catch (error) {
		if (signal?.aborted) throw error;
		// The browser does not tell a page which of these it was.
		throw new Error(
			`The browser could not get this file: ${url.hostname} cannot be reached, or does not let other sites read its files. ` +
				'If the link works in a tab of its own, download the file and open it from there.'
		);
	}
	if (!response.ok) {
		void response.body?.cancel();
		throw new Error(`${url.hostname} did not give the file: it answered ${response.status}.`);
	}
	return linkedFile(url, await readBody(response, limit), kind);
}
