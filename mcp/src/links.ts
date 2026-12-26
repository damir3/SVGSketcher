import { lookup } from 'node:dns';
import { get as getHttp, type IncomingMessage, type RequestOptions } from 'node:http';
import { get as getHttps } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { AgentError, maxFileSize } from '../../src/automation/protocol';
import { linkedFile, parseLink, type LinkedFile, type LinkedFileKind } from '../../src/model/io/linkedFile';

const maxRedirects = 5;
/** Some sites pack files without being asked. */
const unpack: Record<string, () => NodeJS.ReadWriteStream> = { gzip: createGunzip, 'x-gzip': createGunzip, deflate: createInflate, br: createBrotliDecompress };

/** This computer, the networks it is in, and what is no single computer. */
const localAddresses = new BlockList();
for (const [address, prefix] of [
	['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3],
] as const) localAddresses.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) localAddresses.addSubnet(address, prefix, 'ipv6');

export function isLocalAddress(address: string): boolean {
	return localAddresses.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

export interface LinkOptions {
	/** Links to this computer and its network are followed too. */
	local?: boolean;
	/** In bytes. */
	limit?: number;
	/** For the whole file, in milliseconds. */
	timeout?: number;
}

/**
 * Gets files from the web. An agent may follow what it read somewhere, so by default nothing on this computer or
 * its network is asked, not by way of a name or a redirect either.
 */
export class LinkAccess {
	private readonly local: boolean;
	private readonly limit: number;
	private readonly timeout: number;

	constructor({ local = false, limit = maxFileSize, timeout = 60_000 }: LinkOptions = {}) {
		this.local = local;
		this.limit = limit;
		this.timeout = timeout;
	}

	async read(link: string, kind: LinkedFileKind, cancel?: AbortSignal): Promise<LinkedFile> {
		let url: URL;
		try {
			url = parseLink(link);
		} catch (error) {
			throw new AgentError('invalid_request', (error as Error).message);
		}
		const late = AbortSignal.timeout(this.timeout);
		const signal = cancel ? AbortSignal.any([late, cancel]) : late;
		try {
			for (let step = 0; step <= maxRedirects; step++) {
				const response = await this.request(url, signal);
				const { statusCode = 0, headers } = response;
				if (statusCode >= 300 && statusCode < 400 && headers.location) {
					response.destroy();
					url = parseLink(new URL(headers.location, url).href);
					continue;
				}
				if (statusCode !== 200) {
					response.destroy();
					throw new AgentError(statusCode === 404 || statusCode === 410 ? 'not_found' : 'failed', `${url.hostname} did not give the file: it answered ${statusCode}.`);
				}
				return linkedFile(url, await this.body(response), kind);
			}
			throw new AgentError('failed', 'This link leads from one place to another without an end.');
		} catch (error) {
			if (cancel?.aborted) throw new AgentError('failed', 'Cancelled.');
			if (late.aborted) throw new AgentError('failed', `${url.hostname} took longer than ${this.timeout / 1000} seconds to give the file.`);
			if (error instanceof AgentError) throw error;
			const { code, message } = error as NodeJS.ErrnoException;
			throw new AgentError('failed', code ? `The file could not be got from ${url.hostname}: ${message || code}.` : message);
		}
	}

	private request(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
		const refusal = () =>
			new AgentError('not_allowed', `${url.hostname} is on this computer or its network, where this server follows no links. The user can allow it with --local-links in the arguments of the SVG Sketcher server.`);
		// Checked as the connection is made, so that a name cannot lead elsewhere later.
		const publicLookup: LookupFunction = (hostname, options, callback) => {
			lookup(hostname, options, (error, address, family) => {
				const found = typeof address === 'string' ? [address] : (address ?? []).map(each => each.address);
				if (!error && found.some(isLocalAddress)) callback(refusal(), '', 0);
				else callback(error, address as string, family);
			});
		};
		return new Promise((resolve, reject) => {
			// An address in place of a name is not looked up.
			const address = url.hostname.replace(/^\[|\]$/g, '');
			if (!this.local && isIP(address) && isLocalAddress(address)) throw refusal();
			const options: RequestOptions = {
				signal,
				agent: false,
				headers: { accept: '*/*', 'accept-encoding': 'identity', 'user-agent': 'svg-sketcher-mcp' },
				...(this.local ? {} : { lookup: publicLookup }),
			};
			(url.protocol === 'https:' ? getHttps : getHttp)(url, options, resolve).once('error', reject);
		});
	}

	private async body(response: IncomingMessage): Promise<Uint8Array> {
		const parts: Buffer[] = [];
		let size = 0;
		const collect = async (source: AsyncIterable<string | Buffer>) => {
			for await (const chunk of source) {
				const part = chunk as Buffer;
				size += part.length;
				if (size > this.limit) throw new AgentError('failed', `The file is too large. The limit is ${Math.floor(this.limit / 1024 ** 2)} MB.`);
				parts.push(part);
			}
		};
		const packed = unpack[response.headers['content-encoding']?.trim().toLowerCase() ?? ''];
		await (packed ? pipeline(response, packed(), collect) : pipeline(response, collect));
		return Buffer.concat(parts);
	}
}
