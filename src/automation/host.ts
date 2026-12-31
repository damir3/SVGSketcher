import type { SvgExportDimensions } from '../model/io/svgIO';
import type { ViewportState } from '../model/types';
import type { DrawnShapes } from '../model/drawnShapes';
import type { SheetScale } from '../model/sheet';
import type { SketchDocument } from '../model/sketch';
import type { SketchRevision } from '../model/sketchRevision';
import type { ImageFile, Screenshot, ScreenshotOptions } from './protocol';

/** A sketch to draw in place of the open one: what an edit would make of it. */
export interface Draft {
	sketch: SketchDocument;
	/** Curves, texts and constraints to point out. */
	changed: readonly string[];
	/** Curves of the open sketch that the draft no longer has. */
	removed: readonly string[];
}

/** A picture that is ready to be shown. */
export interface LoadedImage {
	objectUrl: string;
	naturalWidth: number;
	naturalHeight: number;
	/** Frees it when the sketch does not take it. */
	discard(): void;
}

/** What the commands need of the application. It keeps them free of the page, so that tests can run them. */
export interface AutomationHost {
	readonly sketch: SketchDocument;
	readonly revision: SketchRevision;
	/** The name of the sketch, as the header shows it. */
	name(): string;
	/** Why the sketch cannot be changed now, in a sentence for the agent. */
	busy(): string | undefined;
	tabVisible?(): boolean;
	/** An edit was made. `first` is when there was nothing before, so that it may be out of view. */
	changed(label: string, first: boolean): void;
	/** One step of Undo or Redo. */
	restore(direction: 'undo' | 'redo'): boolean;
	newSketch(): void;
	/** Puts the contents of a file in place of the sketch. Gives what the user should know of it, or why it failed. */
	openFile(name: string, content: string): { error?: string; notes: string[] };
	/** Asks the user whether unsaved changes may be lost. Left out where there is nobody to ask: they are kept then. */
	confirmReplace?(question: string): Promise<boolean>;
	viewportState(): ViewportState | undefined;
	/** Only a page can measure the texts of dimensions and draw pictures, so these are left out without one. */
	exportDimensions?(strokeWidth?: number): SvgExportDimensions | undefined;
	/** The same as they are printed on a sheet of this scale. */
	paperDimensions?(scale: SheetScale): SvgExportDimensions | undefined;
	/** The same as lines, arcs and texts. */
	dimensionShapes?(scale: SheetScale): DrawnShapes | undefined;
	screenshot?(options: ScreenshotOptions, draft?: Draft): Promise<Screenshot>;
	loadImage?(file: ImageFile): Promise<LoadedImage>;
}
