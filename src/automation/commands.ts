import { getLoadedFont } from '../canvas/fonts';
import { SketchDocument } from '../model/sketch';
import { commandGuide } from './guide';
import type { AutomationHost } from './host';
import { measureTargets } from './measure';
import {
	AgentError,
	exportFormats,
	lengthUnits,
	lineTypeNames,
	maxFileSize,
	offsetSides,
	operationNames,
	sketchSections,
	type AgentCommandName,
	type AgentCommands,
	type AgentStatus,
	type Coordinates,
	type ExportRequest,
	type FileToOpen,
	type HistoryRequest,
	type LengthUnit,
	type MadeFile,
	type MeasureTarget,
	type ScreenshotOptions,
	type SketchEdit,
	type SketchOperation,
	type SketchQuery,
} from './protocol';
import { checkFree, editSketch } from './sketchEdit';
import { curveCount, degreesOfFreedom, isDimension, sketchReport, solverState } from './sketchReport';

type Report = Record<string, unknown>;
type Fields = Record<string, unknown>;
type Handlers = {
	[Name in AgentCommandName]: (
		params: unknown,
		signal?: AbortSignal
	) => AgentCommands[Name]['result'] | Promise<AgentCommands[Name]['result']>;
};

const maxOperations = 200;
const maxHistorySteps = 60;
const labelLimit = 100;
const pixelsPerMillimeter = 96 / 25.4;
const svgScales: Record<LengthUnit, number> = {
	px: 1,
	mm: pixelsPerMillimeter,
	cm: 10 * pixelsPerMillimeter,
	m: 1000 * pixelsPerMillimeter,
	in: 96,
	ft: 12 * 96,
};

const invalid = (message: string) => new AgentError('invalid_request', message);
const isFields = (value: unknown): value is Fields =>
	value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const isIdList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const isPlace = (value: unknown): value is Coordinates =>
	Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
const oneOf = <T extends string>(names: readonly T[], value: unknown): value is T => names.includes(value as T);

/** The parameters as an object with known fields only: a misspelt one is an error and not ignored. */
function read(params: unknown, known: readonly string[]): Fields {
	if (params === undefined || params === null) return {};
	if (!isFields(params)) throw invalid('The parameters are an object.');
	const other = Object.keys(params).find(key => params[key] !== undefined && !known.includes(key));
	if (other !== undefined) throw invalid(`There is no "${other}" here. There is: ${known.join(', ') || 'nothing'}.`);
	return params;
}

function flag(fields: Fields, name: string, otherwise: boolean): boolean {
	const value = fields[name] ?? otherwise;
	if (typeof value !== 'boolean') throw invalid(`${name} is true or false.`);
	return value;
}

function sketchQuery(params: unknown): SketchQuery {
	const { include, ids } = read(params, ['include', 'ids']);
	if (include !== undefined && !(Array.isArray(include) && include.every(name => oneOf(sketchSections, name))))
		throw invalid(`include lists some of: ${sketchSections.join(', ')}.`);
	if (ids !== undefined && !isIdList(ids)) throw invalid('ids lists IDs of curves and points.');
	return { include: include as SketchQuery['include'], ids: ids as string[] | undefined };
}

function measureRequest(params: unknown): MeasureTarget[] {
	const { targets } = read(params, ['targets']);
	if (!Array.isArray(targets) || targets.length < 1 || targets.length > 2)
		throw invalid('targets has one or two of them.');
	return targets as MeasureTarget[];
}

/** What each operation takes, and what of it must be there. */
const operationFields: Record<SketchOperation['op'], { known: string[]; needed: string[] }> = {
	draw: { known: ['geometry', 'constraints'], needed: [] },
	set_dimension: { known: ['id', 'expression'], needed: ['id', 'expression'] },
	remove: { known: ['ids'], needed: ['ids'] },
	trim: { known: ['curve', 'at', 'as'], needed: ['curve', 'at'] },
	break: { known: ['curve', 'at', 'as'], needed: ['curve', 'at'] },
	extend: { known: ['curve', 'end', 'to'], needed: ['curve', 'end'] },
	fillet: { known: ['corners', 'radius', 'as'], needed: ['corners', 'radius'] },
	chamfer: { known: ['corners', 'distance', 'distances', 'angle', 'as'], needed: ['corners'] },
	offset: { known: ['curves', 'distance', 'side', 'chain', 'as'], needed: ['curves', 'distance', 'side'] },
	transform: { known: ['ids', 'move', 'rotate', 'scale', 'center', 'copy', 'as'], needed: ['ids'] },
	mirror: { known: ['ids', 'line', 'as'], needed: ['ids', 'line'] },
	circular_pattern: {
		known: ['ids', 'center', 'count', 'angle', 'symmetric', 'skip', 'as'],
		needed: ['ids', 'center', 'count'],
	},
	rectangular_pattern: { known: ['ids', 'first', 'second', 'skip', 'as'], needed: ['ids', 'first'] },
	set_line_type: { known: ['ids', 'type'], needed: ['ids', 'type'] },
	set_parameter: { known: ['name', 'expression', 'comment'], needed: ['name'] },
	rename_parameter: { known: ['name', 'to'], needed: ['name', 'to'] },
	delete_parameter: { known: ['name'], needed: ['name'] },
};
const isValue = (value: unknown) => isText(value) || Number.isFinite(value);
const text = { fits: isText, what: 'text' };
const value = { fits: isValue, what: 'a number, or an expression as text' };
const yesOrNo = { fits: (entry: unknown) => typeof entry === 'boolean', what: 'true or false' };
const idList = { fits: (entry: unknown) => isIdList(entry) && entry.length > 0, what: 'a list of IDs' };
const direction = { fits: isFields, what: '{ "count", "distance", "along", "symmetric" }' };
const isPair = (value: unknown, fits: (entry: unknown) => boolean) =>
	Array.isArray(value) && value.length === 2 && value.every(fits);
const fieldChecks: Record<string, { fits(value: unknown): boolean; what: string }> = {
	geometry: { fits: Array.isArray, what: 'a list of curves' },
	constraints: { fits: Array.isArray, what: 'a list of relations' },
	id: { fits: isText, what: 'an ID' },
	ids: idList,
	curves: idList,
	type: { fits: value => oneOf(lineTypeNames, value), what: `one of ${lineTypeNames.join(', ')}` },
	name: text,
	to: text,
	as: text,
	comment: { fits: value => typeof value === 'string', what: 'text' },
	expression: value,
	curve: { fits: isText, what: 'the name or the ID of a curve' },
	line: { fits: isText, what: 'the name or the ID of a line, or x or y' },
	at: { fits: isPlace, what: '[x, y]' },
	move: { fits: isPlace, what: '[dx, dy]' },
	end: { fits: value => value === 'start' || value === 'end', what: 'start or end' },
	corners: {
		fits: value =>
			Array.isArray(value) && value.length > 0 && value.every(corner => isText(corner) || isPair(corner, isText)),
		what: 'a list of corners, each a point or two curves: ["a.end", ["a", "b"]]',
	},
	radius: value,
	distance: value,
	distances: { fits: entry => isPair(entry, isValue), what: 'two of them: numbers, or expressions as text' },
	angle: value,
	side: {
		fits: value => oneOf(offsetSides, value) || isPlace(value),
		what: `${offsetSides.join(', ')}, or [x, y], a place on that side`,
	},
	chain: yesOrNo,
	copy: yesOrNo,
	symmetric: yesOrNo,
	rotate: { fits: Number.isFinite, what: 'a number of degrees' },
	scale: { fits: value => Number.isFinite(value) && Number(value) > 0, what: 'a number over 0' },
	center: { fits: value => isText(value) || isPair(value, isValue), what: '[x, y], or the name of a point' },
	count: { fits: Number.isInteger, what: 'a whole number' },
	skip: { fits: Array.isArray, what: 'a list of copies' },
	first: direction,
	second: direction,
};

function operation(value: unknown, index: number): SketchOperation {
	const wrong = (message: string) => invalid(`Operation ${index + 1}: ${message}`);
	if (!isFields(value) || !oneOf(operationNames, value.op)) throw wrong(`op is one of: ${operationNames.join(', ')}.`);
	const { op } = value;
	const { known, needed } = operationFields[op];
	for (const [key, entry] of Object.entries(value)) {
		if (key === 'op' || entry === undefined) continue;
		if (!known.includes(key)) throw wrong(`${op} has no "${key}". It has: ${known.join(', ')}.`);
		if (!fieldChecks[key].fits(entry)) throw wrong(`${key} is ${fieldChecks[key].what}.`);
	}
	const missing = needed.find(key => value[key] === undefined);
	if (missing) throw wrong(`${op} needs ${missing}: ${fieldChecks[missing].what}.`);
	if (op === 'draw' && !value.geometry && !value.constraints) throw wrong('draw needs geometry or constraints.');
	return value as SketchOperation;
}

function editRequest(params: unknown): SketchEdit {
	const fields = read(params, ['expectedVersion', 'label', 'operations', 'dryRun']);
	const { expectedVersion, label, operations } = fields;
	if (!isText(expectedVersion))
		throw invalid('expectedVersion is the version from get_sketch, get_status or the last edit.');
	if (!isText(label)) throw invalid('label says what the edit is, for the user.');
	if (!Array.isArray(operations) || !operations.length || operations.length > maxOperations)
		throw invalid(`operations has 1 to ${maxOperations} of them.`);
	return {
		expectedVersion,
		label: label.trim().slice(0, labelLimit),
		operations: operations.map(operation),
		dryRun: flag(fields, 'dryRun', false),
	};
}

function historyRequest(params: unknown): HistoryRequest {
	const fields = read(params, ['direction', 'steps', 'includeUser']);
	const { direction, steps = 1 } = fields;
	if (direction !== 'undo' && direction !== 'redo') throw invalid('direction is undo or redo.');
	if (!Number.isInteger(steps) || Number(steps) < 1 || Number(steps) > maxHistorySteps)
		throw invalid(`steps is a whole number from 1 to ${maxHistorySteps}.`);
	return { direction, steps: Number(steps), includeUser: flag(fields, 'includeUser', false) };
}

function fileRequest(params: unknown): FileToOpen {
	const { name, content } = read(params, ['name', 'content']);
	if (!isText(name) || !/\.(svg|dxf)$/i.test(name)) throw invalid('name is that of an .svg or .dxf file.');
	if (typeof content !== 'string') throw invalid('content is the text of the file.');
	return { name, content };
}

function exportRequest(params: unknown): ExportRequest {
	const svgOnly = ['strokeWidth', 'regions', 'dimensions'];
	const fields = read(params, ['format', 'units', ...svgOnly, 'engineeringLines', 'construction']);
	const { format, units = 'mm', strokeWidth } = fields;
	if (!oneOf(exportFormats, format)) throw invalid(`format is one of: ${exportFormats.join(', ')}.`);
	const misplaced = (format === 'dxf' ? svgOnly : ['construction']).find(key => fields[key] !== undefined);
	if (misplaced) throw invalid(`${misplaced} is not for ${format.toUpperCase()}.`);
	if (!oneOf(lengthUnits, units) || (format === 'dxf' && units === 'px'))
		throw invalid(`units is one of: ${lengthUnits.filter(unit => format === 'svg' || unit !== 'px').join(', ')}.`);
	if (strokeWidth !== undefined && !(Number.isFinite(strokeWidth) && Number(strokeWidth) > 0))
		throw invalid('strokeWidth is a number of millimeters over 0.');
	return {
		format,
		units,
		...(strokeWidth === undefined ? {} : { strokeWidth: Number(strokeWidth) }),
		regions: flag(fields, 'regions', true),
		dimensions: flag(fields, 'dimensions', false),
		engineeringLines: flag(fields, 'engineeringLines', true),
		construction: flag(fields, 'construction', false),
	};
}

function screenshotRequest(params: unknown): ScreenshotOptions {
	const fields = read(params, ['view', 'area', 'maxSize', 'dimensions', 'constraints', 'grid']);
	const { view = 'fit', area, maxSize = 1024 } = fields;
	if (view !== 'current' && view !== 'fit') throw invalid('view is current or fit.');
	if (!Number.isInteger(maxSize) || Number(maxSize) < 64 || Number(maxSize) > 2048)
		throw invalid('maxSize is a whole number from 64 to 2048.');
	if (area !== undefined) {
		if (!Array.isArray(area) || area.length !== 2 || !area.every(isPlace))
			throw invalid('area is two corners: [[x, y], [x, y]].');
		const [a, b] = area as [Coordinates, Coordinates];
		if (a[0] === b[0] || a[1] === b[1]) throw invalid('The corners of area are opposite: they differ in x and in y.');
	}
	return {
		view,
		...(area ? { area: area as ScreenshotOptions['area'] } : {}),
		maxSize: Number(maxSize),
		dimensions: flag(fields, 'dimensions', true),
		constraints: flag(fields, 'constraints', false),
		grid: flag(fields, 'grid', false),
	};
}

/** An SVG shows a text whose font is not there in another one. */
function fontsReplaced(sketch: SketchDocument): { fontsReplaced?: string[] } {
	const missing = [...sketch.texts.values()].filter(
		({ fontFamily, bold, italic }) => !getLoadedFont(fontFamily, bold, italic)
	);
	return missing.length ? { fontsReplaced: [...new Set(missing.map(({ fontFamily }) => fontFamily))] } : {};
}

function made(content: string, report: Report): MadeFile {
	const size = new TextEncoder().encode(content).length;
	if (size > maxFileSize) {
		const megabytes = (bytes: number) => Math.ceil(bytes / 1024 ** 2);
		throw new AgentError(
			'failed',
			`The file would have ${megabytes(size)} MB. The limit is ${megabytes(maxFileSize)} MB. Nothing was written.`
		);
	}
	return { content, ...report };
}

/** Runs the commands of an agent. The list is closed: nothing else can be asked of the application. */
export function createCommands(
	host: AutomationHost
): (command: string, params: unknown, signal?: AbortSignal) => Promise<unknown> {
	const { sketch, revision } = host;

	function status(): AgentStatus {
		const busy = host.busy();
		const visible = host.tabVisible?.();
		return {
			sketch: {
				name: host.name(),
				version: revision.version,
				unsavedChanges: revision.unsavedChanges,
				curves: curveCount(sketch),
				dimensions: [...sketch.constraints.values()].filter(isDimension).length,
				parameters: sketch.parameters.size,
				degreesOfFreedom: degreesOfFreedom(sketch),
				solver: solverState(sketch),
			},
			...(busy ? { busy } : {}),
			...(visible === undefined ? {} : { tabVisible: visible }),
		};
	}

	/** What is half drawn may be taken back, and is not reported. */
	function settled(): SketchDocument {
		if (sketch.isInTransaction()) throw new AgentError('busy', host.busy() ?? 'The user is drawing now.');
		return sketch;
	}

	/** Goes through the agent's own steps, and stops at one that the user made. */
	function restore({ direction, steps, includeUser }: HistoryRequest, signal?: AbortSignal): Report {
		checkFree(host, signal);
		const done: string[] = [];
		let stopped: string | undefined;
		while (done.length < steps && !stopped) {
			const step = sketch.nextHistoryStep(direction);
			if (!step) stopped = `There is nothing more to ${direction}.`;
			else if (step.label === undefined && !includeUser) {
				stopped = `The next change to ${direction} is the user's, not yours. Ask the user before you ${direction} it with includeUser: true.`;
			} else if (!host.restore(direction)) stopped = 'SVG Sketcher could not do it now.';
			else done.push(step.label ?? 'A change of the user');
		}
		if (!done.length) throw new AgentError('invalid_operation', stopped!);
		return {
			[direction === 'undo' ? 'undone' : 'redone']: done,
			...(stopped ? { stopped } : {}),
			...status(),
		};
	}

	/** Replaces the sketch. When the user is asked first, says so at once: they may take their time. */
	function replace(what: string, run: () => Report): Report {
		if (!revision.unsavedChanges) return { ...run(), ...status() };
		if (!host.confirmReplace) {
			throw new AgentError(
				'not_allowed',
				`The sketch has changes that are in no file, and to ${what} would lose them. ` +
					'Write them with save_copy first, or take them back with undo_redo.'
			);
		}
		void host.confirmReplace(`The connected agent wants to ${what}. Unsaved changes will be lost.`).then(agreed => {
			if (agreed) run();
		});
		throw new AgentError(
			'needs_user',
			`The sketch has unsaved changes, so SVG Sketcher now asks the user whether to ${what}. ` +
				'Tell the user to answer there and wait for them; then get_status shows which sketch is open. If they keep theirs, leave it.'
		);
	}

	function openFile({ name, content }: FileToOpen, signal?: AbortSignal): Report {
		checkFree(host, signal);
		// A file that cannot be read must not cost the user their sketch, nor a question.
		const trial = new SketchDocument();
		const { success, error } = /\.dxf$/i.test(name) ? trial.importDXF(content) : trial.importSVG(content);
		if (!success) throw new AgentError('failed', `${name} could not be read: ${error ?? 'unknown error'}.`);
		return replace(`open ${name}`, () => {
			const { error: failure, notes } = host.openFile(name, content);
			if (failure) throw new AgentError('failed', `${name} was not opened: ${failure}`);
			return { opened: name, ...(notes.length ? { notes } : {}) };
		});
	}

	function exportDrawing(request: ExportRequest): MadeFile {
		const { format, units = 'mm', strokeWidth, regions, dimensions, engineeringLines, construction } = request;
		const source = settled();
		const { version } = revision;
		if (format === 'dxf') {
			const { content, skippedTexts } = source.exportDXF({
				units: units as Exclude<LengthUnit, 'px'>,
				engineeringLines,
				construction,
			});
			return made(content, { version, units, ...(skippedTexts ? { textsLeftOut: skippedTexts } : {}) });
		}
		if (dimensions && !host.exportDimensions)
			throw new AgentError(
				'unavailable',
				'Dimensions are drawn only by SVG Sketcher in a browser. Export without them.'
			);
		const annotations = dimensions ? host.exportDimensions?.(strokeWidth) : undefined;
		const content = source.exportSVG(
			host.viewportState(),
			svgScales[units],
			{ strokeWidth, regions, engineeringLines, images: false, dimensions, metadata: false },
			annotations
		);
		return made(content, {
			version,
			units,
			...(source.images.size ? { imagesLeftOut: source.images.size } : {}),
			...fontsReplaced(source),
		});
	}

	const handlers: Handlers = {
		status,
		sketch: params => {
			const query = sketchQuery(params);
			return { name: host.name(), version: revision.version, ...sketchReport(settled(), query) };
		},
		measure: params => measureTargets(settled(), measureRequest(params)),
		describeCommands: () => commandGuide,
		edit: (params, signal) => editSketch(host, editRequest(params), signal),
		history: (params, signal) => restore(historyRequest(params), signal),
		newSketch: (_params, signal) => {
			checkFree(host, signal);
			return replace('start a new sketch', () => {
				host.newSketch();
				return { created: true };
			});
		},
		openFile: (params, signal) => openFile(fileRequest(params), signal),
		saveCopy: () =>
			made(settled().exportSVG(host.viewportState(), pixelsPerMillimeter), {
				sketch: host.name(),
				version: revision.version,
				...fontsReplaced(sketch),
			}),
		exportDrawing: params => exportDrawing(exportRequest(params)),
		screenshot: params => {
			if (!host.screenshot) throw new AgentError('unavailable', 'There are no pictures without a browser.');
			return host.screenshot(screenshotRequest(params));
		},
	};

	return async (command, params, signal) => {
		if (!Object.hasOwn(handlers, command)) throw invalid(`There is no command "${command}".`);
		return handlers[command as AgentCommandName](params, signal);
	};
}
