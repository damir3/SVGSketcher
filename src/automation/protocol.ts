/**
 * What an open SVG Sketcher tab and the `sketcher-mcp` process on the same computer say to each
 * other over a WebSocket. The tab connects and says hello with the token of its connection code;
 * from then on the process asks and the tab answers. Both sides import this file.
 */
export const agentProtocolVersion = 1;

/** Tells the tab apart from other programs that connect the same way. */
export const agentAppName = 'svg-sketcher';

/** Close codes of the socket after which the tab must not try again with the same code. */
export const agentCloseCodes = { badToken: 4401, badProtocol: 4400 } as const;

export type AgentErrorCode =
	| 'not_connected'
	/** The user is in the middle of something. */
	| 'busy'
	| 'unavailable'
	| 'invalid_request'
	| 'not_found'
	| 'timeout'
	| 'failed'
	/** The sketch changed since the agent read it. */
	| 'version_conflict'
	/** An operation of an edit cannot be done. */
	| 'invalid_operation'
	/** SVG Sketcher asks the user something first. */
	| 'needs_user'
	/** A path outside the folders that the server may use. */
	| 'not_allowed'
	| 'file_exists';

/** The largest file that is read or written. It travels in one message. */
export const maxFileSize = 64 * 1024 ** 2;

export interface AgentStatus {
	sketch: {
		name: string;
		/** Stands for what the sketch holds now. Never the same in two tabs or after a reload. */
		version: string;
		unsavedChanges: boolean;
		curves: number;
		dimensions: number;
		parameters: number;
		degreesOfFreedom: number;
		/** `conflict` when the constraints contradict each other. */
		solver: 'solved' | 'conflict';
	};
	/** Why the sketch cannot be changed right now; absent when it can. */
	busy?: string;
	/** Whether the tab is on screen. A hidden one works too, but browsers slow it down. */
	tabVisible?: boolean;
}

export type Coordinates = [x: number, y: number];

/** A number, or an expression of parameters as text. */
export type SketchValue = number | string;
/** Where a point is, or the name or ID of one that is there already, such as `base.start`. */
export type SketchPlace = [SketchValue, SketchValue] | string;

/** Curves to draw. `as` names them for the constraints and the report. */
export type SketchCurveCommand = { as?: string; construction?: boolean } & (
	| { point: SketchPlace }
	| { line: { from: SketchPlace; to: SketchPlace } }
	| { polyline: { points: SketchPlace[]; closed?: boolean } }
	| { rect: { from: SketchPlace; to: SketchPlace } | { center: SketchPlace; width: SketchValue; height: SketchValue } }
	| { circle: { center: SketchPlace } & ({ radius: SketchValue } | { diameter: SketchValue }) }
	| {
			arc:
				| { center: SketchPlace; from: SketchPlace; to: SketchPlace; clockwise?: boolean }
				| { from: SketchPlace; through: Coordinates; to: SketchPlace };
	  }
	| { slot: { from: SketchPlace; to: SketchPlace; width: SketchValue } }
	| {
			polygon: {
				center: SketchPlace;
				radius: SketchValue;
				sides: number;
				angle?: number;
				to?: 'vertex' | 'side';
			};
	  }
	| { ellipse: { center: SketchPlace; radii: [SketchValue, SketchValue]; angle?: number } }
	| { spline: { points: SketchPlace[]; closed?: boolean } }
);

/** One relation by its name, with what it holds between: `{ distance: ['a.start', 'b'], expression: 'width' }`. */
export type SketchConstraintCommand = { as?: string; expression?: SketchValue } & Record<string, unknown>;

/** Line types that an edit can give to a curve. */
export const lineTypeNames = ['solid', 'construction', 'centerline', 'hidden', 'phantom', 'cutting_plane'] as const;
export type LineTypeName = (typeof lineTypeNames)[number];

export const offsetSides = ['inside', 'outside', 'both'] as const;
export type OffsetSide = (typeof offsetSides)[number];

/** Copies in one direction of a rectangular pattern. */
export interface PatternDirection {
	/** With the original. */
	count: number;
	/** From one to the next. Less than zero goes the other way. */
	distance: SketchValue;
	/** A line that gives the direction, or an axis. */
	along?: string;
	symmetric?: boolean;
}

export type SketchOperation =
	/** Draws the curves, then adds the constraints. */
	| { op: 'draw'; geometry?: SketchCurveCommand[]; constraints?: SketchConstraintCommand[] }
	| { op: 'set_dimension'; id: string; expression: SketchValue }
	/** Curves, points and constraints. */
	| { op: 'remove'; ids: string[] }
	/** Removes the part around a place, up to the curves that cross it. */
	| { op: 'trim'; curve: string; at: Coordinates; as?: string }
	/** Splits the curve where others cross it on both sides of a place. */
	| { op: 'break'; curve: string; at: Coordinates; as?: string }
	| { op: 'extend'; curve: string; end: 'start' | 'end'; to?: string }
	/** Each corner is a point where two curves meet, or the two curves. */
	| { op: 'fillet'; corners: (string | [string, string])[]; radius: SketchValue; as?: string }
	| {
			op: 'chamfer';
			corners: (string | [string, string])[];
			distance?: SketchValue;
			/** Along the first line of the corner, and along the second. */
			distances?: [SketchValue, SketchValue];
			/** With a distance: between the chamfer and the first line. */
			angle?: SketchValue;
			as?: string;
	  }
	| {
			op: 'offset';
			curves: string[];
			distance: SketchValue;
			side: OffsetSide | Coordinates;
			/** Takes along the curves that go on from a single one. True when left out. */
			chain?: boolean;
			as?: string;
	  }
	| {
			op: 'transform';
			ids: string[];
			move?: Coordinates;
			rotate?: number;
			scale?: number;
			/** What turning and scaling leave in place. The middle of the objects when left out. */
			center?: SketchPlace;
			copy?: boolean;
			as?: string;
	  }
	| { op: 'mirror'; ids: string[]; line: string; as?: string }
	| {
			op: 'circular_pattern';
			ids: string[];
			center: SketchPlace;
			/** With the original. */
			count: number;
			/** From the original to the last copy. A whole turn when left out. */
			angle?: SketchValue;
			symmetric?: boolean;
			/** Copies to leave out, from 1. */
			skip?: number[];
			as?: string;
	  }
	| {
			op: 'rectangular_pattern';
			ids: string[];
			first: PatternDirection;
			second?: PatternDirection;
			/** Copies to leave out: [i, j] in the two directions, with the original at [0, 0]. */
			skip?: Coordinates[];
			as?: string;
	  }
	| { op: 'set_line_type'; ids: string[]; type: LineTypeName }
	/** Creates the parameter when there is none of this name; it needs an expression then. */
	| { op: 'set_parameter'; name: string; expression?: SketchValue; comment?: string }
	| { op: 'rename_parameter'; name: string; to: string }
	| { op: 'delete_parameter'; name: string };

export const operationNames = [
	'draw',
	'set_dimension',
	'remove',
	'trim',
	'break',
	'extend',
	'fillet',
	'chamfer',
	'offset',
	'transform',
	'mirror',
	'circular_pattern',
	'rectangular_pattern',
	'set_line_type',
	'set_parameter',
	'rename_parameter',
	'delete_parameter',
] as const satisfies readonly SketchOperation['op'][];

/** Operations made together: all of them as one undoable step, or none. */
export interface SketchEdit {
	/** The version of the sketch the agent has read. */
	expectedVersion: string;
	/** What the edit is, for the user. */
	label: string;
	operations: SketchOperation[];
	/** Try the edit and report what it would do. */
	dryRun?: boolean;
}

export const sketchSections = ['parameters', 'curves', 'dimensions', 'constraints', 'regions'] as const;
export type SketchSection = (typeof sketchSections)[number];

export interface SketchQuery {
	/** All sections when left out. */
	include?: SketchSection[];
	/** Only these curves and points, and the constraints between them. */
	ids?: string[];
}

/** A curve or a point by its ID, a point by its place, or the closed area around a place. */
export type MeasureTarget = string | Coordinates | { region: Coordinates };

export interface HistoryRequest {
	direction: 'undo' | 'redo';
	steps: number;
	/** Go through changes that the user made too. */
	includeUser?: boolean;
}

export interface ScreenshotOptions {
	/** What the user sees, or the whole sketch. Neither is used with an area. */
	view: 'current' | 'fit';
	/** Two opposite corners of what to show, in millimeters. */
	area?: [Coordinates, Coordinates];
	/** The longer side of the image, in pixels. */
	maxSize: number;
	dimensions: boolean;
	constraints: boolean;
	grid: boolean;
}

export interface Screenshot {
	/** A PNG, in base64. */
	data: string;
	width: number;
	height: number;
}

export interface FileToOpen {
	/** With its extension, which tells what it is. */
	name: string;
	content: string;
}

export const exportFormats = ['svg', 'dxf'] as const;
export const lengthUnits = ['px', 'mm', 'cm', 'm', 'in', 'ft'] as const;
export type LengthUnit = (typeof lengthUnits)[number];

export interface ExportRequest {
	format: (typeof exportFormats)[number];
	units?: LengthUnit;
	/** SVG only: the width of the lines, in millimeters. */
	strokeWidth?: number;
	/** SVG only. */
	regions?: boolean;
	dimensions?: boolean;
	/** Centerlines, hidden lines and so on. */
	engineeringLines?: boolean;
	/** DXF only. */
	construction?: boolean;
}

/** A file made in the tab, for the server to write. The other fields are for the agent. */
export type MadeFile = { content: string } & Record<string, unknown>;

type Report = Record<string, unknown>;

/** Every command: what it takes and what it gives back. */
export interface AgentCommands {
	status: { params: undefined; result: AgentStatus };
	sketch: { params: SketchQuery; result: Report };
	measure: { params: { targets: MeasureTarget[] }; result: Report };
	describeCommands: { params: undefined; result: Report };
	edit: { params: SketchEdit; result: Report };
	history: { params: HistoryRequest; result: Report };
	newSketch: { params: undefined; result: Report };
	openFile: { params: FileToOpen; result: Report };
	saveCopy: { params: undefined; result: MadeFile };
	exportDrawing: { params: ExportRequest; result: MadeFile };
	screenshot: { params: ScreenshotOptions; result: Screenshot };
}

export type AgentCommandName = keyof AgentCommands;

export type TabMessage =
	| { type: 'hello'; app: string; protocol: number; token: string }
	/** The user turned to this tab: commands go to the tab used last. */
	| { type: 'focus' }
	| { type: 'result'; id: number; result: unknown }
	| { type: 'error'; id: number; code: AgentErrorCode; message: string; details?: Record<string, unknown> };

export type ServerMessage =
	| { type: 'welcome' }
	| { type: 'request'; id: number; command: string; params?: unknown }
	/** Nobody waits for the answer any more. An edit that has not been made yet is not made. */
	| { type: 'cancel'; id: number };

export class AgentError extends Error {
	readonly code: AgentErrorCode;
	readonly details?: Record<string, unknown>;

	constructor(code: AgentErrorCode, message: string, details?: Record<string, unknown>) {
		super(message);
		this.name = 'AgentError';
		this.code = code;
		this.details = details;
	}
}

/** Also for an error of code bundled on its own, which has another class of the same name. */
export const isAgentError = (error: unknown): error is AgentError =>
	error instanceof Error && error.name === 'AgentError';

export interface ConnectionCode {
	port: number;
	token: string;
}

/** The address fragment of a connection link, as in `http://localhost:5173/#mcp=5190:token`. */
export const linkMark = '#mcp=';

export function connectionCode({ port, token }: ConnectionCode): string {
	return `${port}:${token}`;
}

export function connectionLink(app: string, code: ConnectionCode): string {
	return app.replace(/#.*$/, '') + linkMark + connectionCode(code);
}

/** Reads a connection code, or the whole link it came in. */
export function readConnectionCode(text: string): ConnectionCode | undefined {
	const mark = text.indexOf(linkMark);
	const match = /^(\d{1,5}):([\w-]{16,128})$/.exec((mark < 0 ? text : text.slice(mark + linkMark.length)).trim());
	const port = Number(match?.[1]);
	return match && port > 0 && port < 65536 ? { port, token: match[2] } : undefined;
}
