import type { IConstraint } from '../solver/types';

/** Dimensions are positive. Only an expression can take a coordinate to zero, or across its axis. */
export function allowsDimensionValue(c: IConstraint, value: number, expression?: string): boolean {
	if (!Number.isFinite(value)) return false;
	return value > 0 || (expression !== undefined && 'isCoordinate' in c && c.isCoordinate === true);
}

/** The text of a dimension, unless it is a plain number. */
export function dimensionExpression(text: string, referencedVars: readonly string[]): string | undefined {
	const trimmed = text.trim();
	return referencedVars.length > 0 || isNaN(Number(trimmed.replace(',', '.'))) ? trimmed : undefined;
}
