import type { DrawingLineType } from './lineTypes';
import type { XY } from '../math/vector';

/** A line of text, as every kind of drawing file can hold it. */
export interface DrawnText {
	text: string;
	at: XY;
	/** Height of the capital letters. */
	height: number;
	/** Counterclockwise, in radians. */
	angle: number;
	/** Whether at is the middle of the text, or the start of its line. */
	centered: 'both' | 'across' | false;
	/** How much narrower than usual the letters are. */
	narrowing: number;
}

export interface DrawnPath {
	points: XY[];
	closed: boolean;
	filled?: boolean;
	/** Width on the paper, in millimeters. */
	width?: number;
	dash?: DrawingLineType;
}

/** Counterclockwise from one angle to the other, in radians. */
export interface DrawnArc {
	center: XY;
	radius: number;
	from: number;
	to: number;
	/** Width on the paper, in millimeters. */
	width?: number;
}

/** What is drawn over the geometry, such as dimensions and the frame of a sheet, in the coordinates of the sketch. */
export interface DrawnShapes {
	paths: DrawnPath[];
	arcs: DrawnArc[];
	texts: DrawnText[];
}
