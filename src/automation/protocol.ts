import type { SurfaceFinish, ToleranceKind, ToleranceModifier } from '../model/drawingSymbols';
import type { SheetField, SheetFormat, SheetScale } from '../model/sheetFormats';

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

export const sheetOrientations = ['portrait', 'landscape'] as const;
export type SheetOrientation = (typeof sheetOrientations)[number];

/** A number, or an expression of parameters as text. */
export type SketchValue = number | string;
/** Where a point is, or the name or ID of one that is there already, such as `base.start`. */
export type SketchPlace = [SketchValue, SketchValue] | string;

/** Curves to draw. `as` names them in the sketch, for later edits too. */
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
	| { text: SketchTextCommand }
);

export const textAligns = ['left', 'center', 'right'] as const;
export const textVerticals = ['top', 'middle', 'bottom'] as const;

export interface TextStyle {
	/** Of the letters, in millimeters. */
	height?: number;
	align?: (typeof textAligns)[number];
	bold?: boolean;
	italic?: boolean;
	font?: string;
}

/** A text at a place, or along a curve. */
export type SketchTextCommand = { text: string } & TextStyle &
	(
		| { at: Coordinates; vertical?: (typeof textVerticals)[number]; angle?: number }
		| { on: string; side?: 'above' | 'below' }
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

/** Read by the server, or got from the web by the page. */
export interface ImageFile {
	name: string;
	/** In base64. */
	data: string;
}

/** A place in an image, in pixels from its top left corner, and where in the drawing it belongs. */
export interface ImageMatch {
	pixel: Coordinates;
	at: Coordinates;
}

/** Where an image is and how large: by two places in it, or by its middle and its width. */
export interface ImagePlacement {
	match?: [ImageMatch, ImageMatch];
	/** The width and height of the image as the agent saw it, when that was not its full size. */
	pixelsOf?: Coordinates;
	at?: Coordinates;
	width?: number;
	angle?: number;
	/** From 0 to 1. */
	opacity?: number;
}

export type SketchOperation =
	/** Draws the curves, then adds the constraints. */
	| { op: 'draw'; geometry?: SketchCurveCommand[]; constraints?: SketchConstraintCommand[] }
	| { op: 'set_dimension'; id: string; expression: SketchValue }
	/** Puts the label of a dimension at a place, and its line along with it. */
	| { op: 'place_dimension'; id: string; at: Coordinates }
	/** Writes something around the value of a dimension. An empty text takes it away. */
	| { op: 'label_dimension'; id: string; before?: string; after?: string; below?: string }
	/** A note with an arrow to a point or a curve. Without a place, it finds one. */
	| { op: 'add_leader'; to: string; text: string; below?: string; touch?: Coordinates; at?: Coordinates; as?: string }
	/** Crosses at the centers of circles, arcs and ellipses, or at points. */
	| {
			op: 'add_center_marks';
			ids: string[];
			/** The center of a ring of holes, or a curve around it: the crosses turn towards it. */
			around?: string;
			/** How far the lines go past the curve. */
			extend?: number;
			as?: string;
	  }
	/** An axis through two centers, or midway between two lines. */
	| { op: 'add_centerline'; between: [string, string]; extend?: number; as?: string }
	/** Changes a text, or the text of a leader. */
	| ({
			op: 'set_text';
			id: string;
			text?: string;
			/** Leaders only. */
			below?: string;
			vertical?: (typeof textVerticals)[number];
	  } & TextStyle)
	/** Puts a picture under the drawing. */
	| ({ op: 'place_image'; file: ImageFile } & ImagePlacement)
	/** Changes an image. A file takes the place of the one it shows, or links one that is missing. */
	| ({ op: 'set_image'; id: string; file?: ImageFile } & ImagePlacement)
	/** Finds places for the dimensions, all of them when ids are left out, clear of the curves and of each other. */
	| { op: 'arrange_dimensions'; ids?: string[] }
	/** The roughness of a surface. It stands on the curve unless at is away from it. */
	| {
			op: 'add_surface_finish';
			to: string;
			text?: string;
			finish?: SurfaceFinish;
			touch?: Coordinates;
			at?: Coordinates;
			as?: string;
	  }
	/** A frame with a geometric tolerance, and an arrow to what it is for. */
	| {
			op: 'add_tolerance';
			to: string;
			kind: ToleranceKind;
			value: string;
			diameter?: boolean;
			modifier?: ToleranceModifier;
			datums?: string[];
			touch?: Coordinates;
			at?: Coordinates;
			as?: string;
	  }
	/** The letter of a datum, for tolerances. */
	| { op: 'add_datum'; to: string; letter?: string; touch?: Coordinates; at?: Coordinates; as?: string }
	/** Draws thin lines across the closed region around a place, as in a section. */
	| {
			op: 'set_hatching';
			at: Coordinates;
			angle?: number;
			/** In mm: on the paper with a sheet, in the sketch without one. */
			spacing?: number;
			remove?: boolean;
	  }
	/** Puts a sheet of paper with a frame and a title block around the drawing, or changes the one that is there. */
	| {
			op: 'set_sheet';
			/** Needed for a new one. */
			format?: SheetFormat;
			orientation?: SheetOrientation;
			/** The largest at which the drawing fits when it is auto. */
			scale?: SheetScale | 'auto';
			/** The lower left corner of the paper. The drawing is in the middle when left out. */
			at?: Coordinates;
			/** What to write in the title block. An empty text empties its place. */
			fields?: Partial<Record<SheetField, string>>;
			remove?: boolean;
	  }
	/** Shows a round part of the drawing larger on the sheet. With the letter of one that is there, changes it. */
	| {
			op: 'set_detail';
			letter?: string;
			/** The middle of the part. */
			center?: Coordinates;
			radius?: number;
			scale?: SheetScale;
			/** The middle of the view, in the sketch as everything is. */
			at?: Coordinates;
			remove?: boolean;
	  }
	/** Another name for something. A shape takes its parts along. Without a new name, the old one goes. */
	| { op: 'rename'; id: string; to?: string }
	/** Curves, points, constraints, texts and images. */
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
	'place_dimension',
	'arrange_dimensions',
	'set_sheet',
	'set_detail',
	'set_hatching',
	'add_surface_finish',
	'add_tolerance',
	'add_datum',
	'label_dimension',
	'add_leader',
	'add_center_marks',
	'add_centerline',
	'set_text',
	'place_image',
	'set_image',
	'rename',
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
	/** With dryRun: also draw what would come of it. */
	picture?: PreviewOptions;
}

export const sketchSections = ['parameters', 'curves', 'dimensions', 'constraints', 'regions'] as const;
export type SketchSection = (typeof sketchSections)[number];

export interface SketchQuery {
	/** All sections when left out. */
	include?: SketchSection[];
	/** Only these curves and points by ID or name, and the constraints between them. */
	ids?: string[];
}

/** A curve or a point by its ID or name, a point by its place, or the closed area around a place. */
export type MeasureTarget = string | Coordinates | { region: Coordinates };

export interface HistoryRequest {
	direction: 'undo' | 'redo';
	steps: number;
	/** Go through changes that the user made too. */
	includeUser?: boolean;
}

export const screenshotViews = ['fit', 'current', 'sheet'] as const;

export interface ScreenshotOptions {
	/** What the user sees, the whole sketch, or the sheet as it is printed. None is used with an area. */
	view: (typeof screenshotViews)[number];
	/** Two opposite corners of what to show, in millimeters. */
	area?: [Coordinates, Coordinates];
	/** The longer side of the image, in pixels. */
	maxSize: number;
	dimensions: boolean;
	constraints: boolean;
	grid: boolean;
	/** The images under the drawing. */
	images: boolean;
}

/** A picture of an edit that is only tried. */
export interface PreviewOptions extends ScreenshotOptions {
	/** Show what is new or moved in the color of a selection, and the curves that go away in red. */
	highlight: boolean;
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
	/** The sheet of paper with its frame and title block. An SVG gets the size of the paper then. */
	sheet?: boolean;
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
	/** Points and ends closer than near should perhaps meet. In millimeters; it goes by the size of the drawing, its shortest curve and its smallest dimension when left out. */
	check: { params: { near?: number }; result: Report };
	describeCommands: { params: undefined; result: Report };
	edit: { params: SketchEdit; result: Report & { picture?: Screenshot } };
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
