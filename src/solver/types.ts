import type { DimensionFootprint } from '../canvas/dimensionGeometry';
import type { ReferenceMeasurement } from '../kernel/inspectionTypes';
import type { Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import type { Viewport } from '../canvas/viewport';
import type { IInspectable } from '../ui/panels/inspector/types';

export type ConstraintType =
	| 'fixed'
	| 'coincident'
	| 'point_on_line'
	| 'point_on_circle'
	| 'point_on_ellipse'
	| 'point_on_spline'
	| 'horizontal'
	| 'vertical'
	| 'distance'
	| 'radius'
	| 'equal_length'
	| 'equal_radius'
	| 'parallel'
	| 'collinear'
	| 'perpendicular'
	| 'concentric'
	| 'tangent_line_circle'
	| 'tangent_circle_circle'
	| 'midpoint'
	| 'drag_point'
	| 'angle'
	| 'arc_endpoints'
	| 'ellipse_axis'
	| 'elliptical_arc_endpoints'
	| 'point_to_line_distance'
	| 'symmetry'
	| 'circular_pattern'
	| 'rectangular_pattern'
	| 'offset'
	| 'leader'
	| 'surface_finish'
	| 'geometric_tolerance'
	| 'datum_feature'
	| 'center_mark'
	| 'centerline';

/** What a dimension says around its value: before and after it, and in a second line. */
export interface DimensionCaption {
	before?: string;
	after?: string;
	below?: string;
}

export interface ParamRef {
	id: string;
	get(): number;
	set(val: number): void;
	isFixed?: boolean;
	/** Optional lower bound enforced inside the solver iterations. */
	min?: number;
}

/** Per-call options for NumericalSolver.solve */
export interface SolveCallOptions {
	/** Parameters treated as fixed for this solve call only */
	lockedParams?: Set<string>;
	/**
	 * Relative "stiffness" of parameters in the LM damping term. Values > 1 make the
	 * solver prefer changing other parameters first (parameter changes last).
	 */
	paramStiffness?: Map<string, number>;
	/** Skip the (expensive) degrees-of-freedom rank computation */
	skipDoF?: boolean;
}

export interface JacobianEntry {
	row: number; // equation index
	col: number; // parameter index
	val: number; // partial derivative dF_row / dX_col
}

export interface IConstraint extends IInspectable {
	readonly id: string;
	readonly type: ConstraintType;
	name: string;
	weight: number;
	isSoft?: boolean;
	isDimensional?: boolean;
	/** A measured dimension that never contributes equations or moves geometry. */
	isReference?: boolean;
	getReferenceMeasurement?(paramMap: Map<string, number>, sketch?: SketchDocument): ReferenceMeasurement;
	updateReferenceValue?(paramMap: Map<string, number>, sketch?: SketchDocument, measured?: number): void;
	value?: number;
	expression?: string;
	caption?: DimensionCaption;
	entityIds: string[];

	getEquationsCount(): number;
	evaluate(paramMap: Map<string, number>): number[];
	jacobian(paramIndices: Map<string, number>, baseRow: number, paramMap: Map<string, number>): JacobianEntry[];
	/** Verify the geometric meaning when small residuals alone can hide a degenerate solution. */
	isSatisfied?(paramMap: Map<string, number>): boolean;
	/** Move a dimension label using a canvas position in screen pixels. */
	moveLabelTo?(screen: Vec2, sketch: SketchDocument, viewport: Viewport): void;
	/** What the dimension takes up on the screen. */
	getFootprint?(sketch: SketchDocument, viewport: Viewport): DimensionFootprint | null;
	/** Screen position for opening the dimension editor on this constraint. */
	getLabelScreenPos?(sketch: SketchDocument, viewport: Viewport): Vec2 | null;
	/** Whether this constraint is an internal structural helper not selectable by the user. */
	isInternalConstraint?(sketch: SketchDocument): boolean;
	/** Toggle suppression of a pattern copy index, returning true if handled. */
	toggleSuppressedCopy?(sketch: SketchDocument, copyIndex: number): boolean;
	render?(context: any): void;
	distanceTo?(screen: any, sketch: any, viewport: any, thresholdPx?: number): number | null;
}

export interface SolverOptions {
	maxIterations?: number;
	tolerance?: number;
	/** Minimum relative error decrease required when stopping on small gradient norm; 0 stops immediately. */
	gradRelTolerance?: number;
	initialLambda?: number;
	lambdaFactor?: number;
	minLambda?: number;
	maxLambda?: number;
}

export type SolverStatus = 'CONVERGED' | 'UNDER_CONSTRAINED' | 'OVER_CONSTRAINED' | 'MAX_ITERATIONS';

export interface SolverResult {
	status: SolverStatus;
	iterations: number;
	initialError: number;
	finalError: number;
	degreesOfFreedom: number;
	/** Parameters with no motion under the hard constraints, including locked parameters. */
	constrainedParams: ReadonlySet<string>;
	freeParametersCount: number;
	equationsCount: number;
}
