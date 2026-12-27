/**
 * Bundles the server into one file that runs without node_modules, and next to it, once the geometry kernel is
 * built, what works without a browser. With --test, bundles and runs the tests instead.
 */
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./', import.meta.url));
const packing = process.argv.includes('--pack');
const options = {
	absWorkingDir: root,
	bundle: true,
	platform: 'node',
	target: 'node20',
	format: 'esm',
	outExtension: { '.js': '.mjs' },
	// Bundled CommonJS packages still ask for Node's modules with require().
	banner: {
		js: "import { createRequire as bundleRequire } from 'node:module';\nconst require = bundleRequire(import.meta.url);",
	},
};
const program = { entryPoints: { 'svg-sketcher-mcp': 'src/main.ts' } };

const app = join(root, '..');
const kernel = { bindings: join(app, 'public/kernel/sketcher_wasm.js'), wasm: join(app, 'public/kernel/sketcher_wasm_bg.wasm') };
const headlessPlugin = {
	name: 'sketcher-headless',
	setup(plugin) {
		plugin.onResolve({ filter: /^sketcher:kernel$/ }, () => ({ path: kernel.bindings }));
		plugin.onResolve({ filter: /\/canvas\/fonts$/ }, () => ({ path: join(root, 'headless/fonts.ts') }));
	},
};

/** Leaves it out when the geometry kernel is not built yet: the server then works with a tab only. */
async function buildHeadless(folder) {
	const missing = Object.values(kernel).filter(path => !existsSync(path));
	if (missing.length) {
		if (packing) throw new Error('The npm package needs the geometry kernel. Run "npm run build:kernel" at the repository root first.');
		console.warn(`Built without --headless: ${missing.join(', ')} not found. Run "npm run build:kernel" in the SVG Sketcher folder first.`);
		return;
	}
	const outdir = join(folder, 'headless');
	await build({ ...options, entryPoints: ['headless/host.ts'], outdir, plugins: [headlessPlugin] });
	copyFileSync(kernel.wasm, join(outdir, 'sketcher.wasm'));
	if (!packing) cpSync(join(app, 'public/fonts'), join(outdir, 'fonts'), { recursive: true });
}

/** The npm package has no runtime dependencies. Ship notices for the libraries in the two bundles. */
function packageFiles() {
	const dist = join(root, 'dist');
	copyFileSync(join(app, 'LICENSE'), join(dist, 'LICENSE-APACHE-2.0'));
	for (const file of ['skills/svg-sketcher/SKILL.md', 'skills/svg-sketcher/LICENSE']) {
		cpSync(join(app, file), join(dist, file));
	}
	const fonts = join(root, 'node_modules/@pages-js/fonts/fonts');
	for (const file of readdirSync(fonts)) {
		if (file.startsWith('Liberation')) cpSync(join(fonts, file), join(dist, 'headless/fonts', file));
	}
	const libraries = ['@modelcontextprotocol/server', '@modelcontextprotocol/core', '@opentelemetry/api', '@xmldom/xmldom', 'ws', 'zod', 'opentype.js'];
	const notices = libraries.map(name => {
		const folder = name === 'opentype.js' ? app : root;
		return `${name}\n${readFileSync(join(folder, 'node_modules', name, 'LICENSE'), 'utf8')}`;
	});
	writeFileSync(join(dist, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'));
}

if (process.argv.includes('--test')) {
	const outdir = mkdtempSync(join(tmpdir(), 'svg-sketcher-mcp-tests-'));
	try {
		const names = readdirSync(join(root, 'test')).filter(name => name.endsWith('.test.ts'));
		await Promise.all([
			build({ ...options, entryPoints: names.map(name => join('test', name)), outdir, entryNames: '[name]' }),
			build({ ...options, ...program, outdir }),
			buildHeadless(outdir),
		]);
		const built = names.map(name => join(outdir, name.replace(/\.ts$/, '.mjs')));
		process.exitCode = spawnSync(process.execPath, ['--test', ...built], { cwd: root, stdio: 'inherit' }).status ?? 1;
	} finally {
		rmSync(outdir, { recursive: true, force: true });
	}
} else {
	await Promise.all([build({ ...options, ...program, outdir: 'dist' }), buildHeadless(join(root, 'dist'))]);
	if (packing) packageFiles();
}
