import startKernel, * as bindings from 'sketcher:kernel';
import { readFile } from 'node:fs/promises';
import { createCommands } from '../../src/automation/commands';
import type { AutomationHost } from '../../src/automation/host';
import { AgentError, type AgentCommandName, type AgentCommands } from '../../src/automation/protocol';
import { setGeometryKernel } from '../../src/kernel';
import { createWasmGeometryKernel, type WasmKernelBindings } from '../../src/kernel/wasm';
import { SketchDocument } from '../../src/model/sketch';
import { SketchRevision } from '../../src/model/sketchRevision';
import type { ViewportState } from '../../src/model/types';
import { describeDxfImport } from '../../src/ui/dxfImportNotes';
import type { CommandHost, RequestOptions } from '../src/host';
import { provideDomParser } from './xml';

const newName = 'Untitled Sketch';

/** What the commands work on: a sketch of its own, with nobody to show it to or to ask. */
function headlessSketch(): AutomationHost {
	const sketch = new SketchDocument();
	const revision = new SketchRevision(sketch);
	let name = newName;
	/** What the file said of the view. It goes back into the file. */
	let view: ViewportState | undefined;
	const replaced = (by: string, viewport?: ViewportState) => {
		name = by;
		view = viewport;
		revision.markSaved();
	};
	return {
		sketch,
		revision,
		name: () => name,
		busy: () => undefined,
		changed: () => {},
		restore: direction => (direction === 'undo' ? sketch.undo() : sketch.redo()),
		newSketch: () => {
			sketch.clear();
			sketch.clearHistory();
			replaced(newName);
		},
		openFile: (fileName, content) => {
			const title = fileName.replace(/\.(svg|dxf)$/i, '');
			if (/\.dxf$/i.test(fileName)) {
				const result = sketch.importDXF(content);
				if (!result.success) return { error: result.error ?? 'Unknown error', notes: [] };
				replaced(title);
				return { notes: describeDxfImport(result) };
			}
			const { success, error, viewport } = sketch.importSVG(content);
			if (!success) return { error: error ?? 'Unknown error', notes: [] };
			replaced(title, viewport);
			return { notes: sketch.images.size ? ['Its images are not in the file: only the user can link them again, in SVG Sketcher.'] : [] };
		},
		viewportState: () => view,
	};
}

/** SVG Sketcher without a browser: the sketch and the geometry kernel are in this process. */
export async function startHeadless(log: (message: string) => void): Promise<CommandHost> {
	await startKernel({ module_or_path: await readFile(new URL('./sketcher.wasm', import.meta.url)) });
	setGeometryKernel(createWasmGeometryKernel(bindings as unknown as WasmKernelBindings));
	provideDomParser();
	const sketch = headlessSketch();
	const run = createCommands(sketch);
	return {
		// A command holds this process until it is done, so there is nothing to time or to cancel on the way.
		async request<Name extends AgentCommandName>(command: Name, params: AgentCommands[Name]['params'], { signal }: RequestOptions = {}) {
			if (signal?.aborted) throw new AgentError('failed', 'Cancelled.');
			return (await run(command, params, signal)) as AgentCommands[Name]['result'];
		},
		saved: version => {
			if (version === sketch.revision.version) sketch.revision.markSaved();
		},
		async close() {
			if (sketch.revision.unsavedChanges) log('The sketch had changes that were in no file.');
		},
	};
}
