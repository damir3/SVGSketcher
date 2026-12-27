#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { TabBridge } from './bridge';
import { drawingExtensions, FileAccess, workingFolder } from './files';
import type { CommandHost } from './host';
import { LinkAccess } from './links';
import { defaultPairingFile, newToken, readPairing, savePairing } from './pairing';
import { createSketcherServer, type ServerOptions } from './server';

const defaultApp = 'https://damir3.github.io/SVGSketcher/';
const help = `svg-sketcher-mcp: lets an MCP client work with a sketch of SVG Sketcher.

  svg-sketcher-mcp [options]                     Works with an SVG Sketcher tab in the browser
  svg-sketcher-mcp --headless [file] [options]   Works without a browser, on an SVG or DXF file, a link to one, or an empty sketch

  --app <url>       Where SVG Sketcher is served (default: ${defaultApp})
  --root <folder>   A folder whose drawings may be read and written; give it again for more
                    (default: the folder the server is started in, unless that is the home folder or above it)
  --local-links     Also follow links to this computer and its network. Others are always followed
  --pairing <file>  Where the port and token are kept (default: ${defaultPairingFile})

Without a browser there are no pictures, and the sketch is kept only by save_copy, in a folder of --root.
`;

/** Where SVG Sketcher runs: the development server, the production build served locally, and the live demo. */
const knownOrigins = [
	'http://127.0.0.1:5173',
	'http://localhost:5173',
	'http://127.0.0.1:4173',
	'http://localhost:4173',
	'https://damir3.github.io',
];

// Standard output belongs to the MCP protocol.
const log = (message: string) => console.error(`[svg-sketcher-mcp] ${message}`);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		app: { type: 'string', default: defaultApp },
		headless: { type: 'boolean', default: false },
		root: { type: 'string', multiple: true },
		'local-links': { type: 'boolean', default: false },
		pairing: { type: 'string', default: defaultPairingFile },
		help: { type: 'boolean', default: false },
	},
});

/** Waits for a tab to connect. */
async function tabHost(): Promise<Pick<ServerOptions, 'host' | 'tab'>> {
	const saved = readPairing(values.pairing);
	const bridge = await TabBridge.start({
		port: saved?.port ?? 0,
		token: saved?.token ?? newToken(),
		origins: [...knownOrigins, new URL(values.app).origin],
		log,
	});
	if (!saved) {
		try {
			savePairing(values.pairing, bridge.code);
		} catch (error) {
			log(`Could not save the connection code, so it changes with each start: ${messageOf(error)}`);
		}
	}
	log(`Waiting for an SVG Sketcher tab on port ${bridge.port}.`);
	return { host: bridge, tab: { connection: bridge, app: values.app } };
}

/** The user named the file, so it need not be in an allowed folder, nor its link lead to the web. */
async function namedFile(path: string) {
	if (/^https?:\/\//i.test(path)) return { from: path, ...(await new LinkAccess({ local: true }).read(path, 'drawing')) };
	const from = await realpath(path);
	return { from, ...(await new FileAccess([dirname(from)]).read(from, drawingExtensions)) };
}

/** Opens the sketch in this process. */
async function headlessHost(path: string | undefined): Promise<Pick<ServerOptions, 'host'>> {
	const module = new URL('./headless/host.mjs', import.meta.url);
	if (!existsSync(module))
		throw new Error('This server was built without the geometry kernel. Run "npm run build:kernel" in the SVG Sketcher folder, and then "npm run build" in mcp.');
	const { startHeadless } = (await import(module.href)) as {
		startHeadless(log: (message: string) => void): Promise<CommandHost>;
	};
	const host = await startHeadless(log);
	if (path === undefined) {
		log('Started without a browser, on an empty sketch.');
		return { host };
	}
	const { from, name, data } = await namedFile(path);
	const { notes = [] } = await host.request('openFile', { name, content: new TextDecoder().decode(data) });
	log([`Opened ${from}, without a browser.`, ...(notes as string[])].join(' '));
	return { host };
}

/** What keeps the server from starting is the user's to mend, so it is said without a stack. */
async function start(): Promise<void> {
	if (positionals.length > (values.headless ? 1 : 0))
		throw new Error(values.headless ? 'Give one file to open.' : `${positionals[0]} is opened only with --headless.`);
	const files = await FileAccess.to(values.root ?? (await workingFolder(process.cwd())));
	const links = new LinkAccess({ local: values['local-links'] });
	const options = await (values.headless ? headlessHost(positionals[0]) : tabHost());
	const server = serveStdio(() => createSketcherServer({ ...options, files, links }));
	let closing = false;
	const close = async () => {
		if (closing) return;
		closing = true;
		await Promise.allSettled([server.close(), options.host.close()]);
		process.exit(0);
	};
	process.once('SIGINT', close);
	process.once('SIGTERM', close);
	// The client went away.
	process.stdin.once('end', close);
	process.stdin.once('close', close);
	log(`Folders: ${files.folders.join(', ') || 'none; add one with --root'}.`);
}

if (values.help) {
	console.error(help);
} else {
	start().catch((error: unknown) => {
		log(messageOf(error));
		process.exit(1);
	});
}
