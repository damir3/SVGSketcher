import type { SketchDocument } from './sketch';
import { allowsDimensionValue } from './dimensionValue';
import { CircularPatternConstraint, RectangularPatternConstraint } from '../solver/constraints';
import {
	validateExpression,
	evaluateParameterGraph,
	isValidParameterName,
	renameParametersInExpression,
	type SketchParameter,
} from '../math/expression';

export function getParameterValuesMap(sketch: SketchDocument): Map<string, number> {
	const map = new Map<string, number>();
	for (const [name, p] of sketch.parameters) {
		map.set(name, p.value);
	}
	return map;
}

export function evaluateSketchExpression(
	sketch: SketchDocument,
	expr: string
): {
	value?: number;
	isValid: boolean;
	error?: string;
	referencedVars: string[];
} {
	return validateExpression(expr, getParameterValuesMap(sketch));
}

export function addSketchParameter(
	sketch: SketchDocument,
	name: string,
	expression: string,
	comment?: string
): { success: boolean; error?: string; parameter?: SketchParameter } {
	const nameCheck = isValidParameterName(name);
	if (!nameCheck.isValid) {
		return { success: false, error: nameCheck.error };
	}
	if (sketch.parameters.has(name)) {
		return { success: false, error: `Parameter '${name}' already exists` };
	}
	const result = applySketchParameters(sketch, [...sketch.getAllParameters(), { name, expression, comment }]);
	return result.success ? { success: true, parameter: sketch.getParameter(name) } : result;
}

export function updateSketchParameter(
	sketch: SketchDocument,
	name: string,
	newName: string,
	newExpr: string,
	comment?: string
): { success: boolean; error?: string } {
	const existing = sketch.parameters.get(name);
	if (!existing) {
		return { success: false, error: `Parameter '${name}' not found` };
	}
	if (newName !== name) {
		const nameCheck = isValidParameterName(newName);
		if (!nameCheck.isValid) {
			return { success: false, error: nameCheck.error };
		}
		if (sketch.parameters.has(newName)) {
			return { success: false, error: `Parameter '${newName}' already exists` };
		}
	}
	const renames = name === newName ? new Map<string, string>() : new Map([[name, newName]]);
	const definitions = sketch.getAllParameters().map(p => {
		if (p === existing) return { ...p, name: newName, expression: newExpr, comment };
		return renames.size ? { ...p, expression: renameParametersInExpression(p.expression, renames) } : p;
	});
	return applySketchParameters(sketch, definitions, renames);
}

export function deleteSketchParameter(sketch: SketchDocument, name: string): { success: boolean; error?: string } {
	if (!sketch.parameters.has(name)) {
		return { success: false, error: `Parameter '${name}' not found` };
	}
	return applySketchParameters(
		sketch,
		sketch.getAllParameters().filter(p => p.name !== name)
	);
}

export type ParameterDefinition = Pick<SketchParameter, 'name' | 'expression' | 'comment'> & { id?: string };

type ParameterEditResult = { success: boolean; error?: string };

// Evaluate the entire draft before changing any targets. A valid parameter graph
// can still leave a dimension undefined or outside its allowed range.
function prepareParameterUpdates(
	sketch: SketchDocument,
	definitions: readonly ParameterDefinition[],
	renames: ReadonlyMap<string, string>
) {
	const { values, errors } = evaluateParameterGraph([...definitions]);
	const updates = new Map<string, () => boolean>();
	for (const c of sketch.constraints.values()) {
		if (c.isReference) continue;
		const evaluate = (expression: string) => {
			const formula = renames.size ? renameParametersInExpression(expression, renames) : expression;
			const result = validateExpression(formula, values);
			if (result.value === undefined) {
				errors.set(c.id, `${formula} — ${result.error}`);
				return;
			}
			return { formula, value: result.value };
		};

		if (c instanceof RectangularPatternConstraint) {
			const first = c.distance1Expression ? evaluate(c.distance1Expression) : undefined;
			const second = c.distance2Expression ? evaluate(c.distance2Expression) : undefined;
			if (first || second) {
				updates.set(c.id, () =>
					sketch.updateRectangularPattern(c.id, {
						distance1: first?.value,
						distance1Expression: first?.formula,
						distance2: second?.value,
						distance2Expression: second?.formula,
					})
				);
			}
		} else if (c instanceof CircularPatternConstraint) {
			if (!c.totalAngleExpression) continue;
			const angle = evaluate(c.totalAngleExpression);
			if (!angle) continue;
			if (Math.abs(angle.value) <= 1e-3) {
				errors.set(c.id, `${angle.formula} — Pattern angle magnitude must exceed 0.001°`);
				continue;
			}
			updates.set(c.id, () =>
				sketch.updateCircularPattern(c.id, {
					totalAngle: angle.value,
					totalAngleExpression: angle.formula,
				})
			);
		} else if (c.expression) {
			const dimension = evaluate(c.expression);
			if (!dimension) continue;
			if (!allowsDimensionValue(c, dimension.value, dimension.formula)) {
				errors.set(c.id, `${dimension.formula} = ${dimension.value} — Dimension must be positive`);
				continue;
			}
			updates.set(c.id, () => {
				if (!sketch.applyConstraintValueDirectly(c, dimension.value, undefined, dimension.formula)) return false;
				c.expression = dimension.formula;
				return true;
			});
		}
	}

	function applyUpdates() {
		for (const [id, update] of updates) {
			if (!update()) {
				errors.set(id, 'Cannot apply the calculated value to this constraint');
				break;
			}
		}
	}
	return { values, errors, applyUpdates };
}

function firstError(errors: Map<string, string>): ParameterEditResult {
	const [id, message] = errors.entries().next().value!;
	return { success: false, error: `${id}: ${message}` };
}

export function applySketchParameters(
	sketch: SketchDocument,
	definitions: readonly ParameterDefinition[],
	renames: ReadonlyMap<string, string> = new Map()
): ParameterEditResult {
	const { values, errors, applyUpdates } = prepareParameterUpdates(sketch, definitions, renames);
	if (errors.size) return firstError(errors);
	const existing = sketch.getAllParameters();
	if (
		definitions.length === existing.length &&
		definitions.every((definition, index) => {
			const current = existing[index];
			return (
				definition.id === current.id &&
				definition.name === current.name &&
				definition.expression === current.expression &&
				(definition.comment ?? '') === (current.comment ?? '')
			);
		})
	)
		return { success: true };

	const ids = new Set(existing.map(parameter => parameter.id));
	const previous = new Map(existing.map(parameter => [parameter.id, parameter]));
	sketch.beginTransaction();
	try {
		sketch.parameters.clear();
		for (const definition of definitions) {
			let id = definition.id;
			if (id === undefined) {
				do {
					id = sketch.nextId('Param');
				} while (ids.has(id));
				ids.add(id);
			}
			const parameter = { ...definition, id, value: values.get(definition.name)! };
			const current = previous.get(id);
			sketch.parameters.set(definition.name, current ? Object.assign(current, parameter) : parameter);
		}
		applyUpdates();
		if (errors.size) {
			sketch.rollbackTransaction();
			return firstError(errors);
		}
		sketch.solve();
	} catch (error) {
		sketch.rollbackTransaction();
		throw error;
	}
	sketch.commitTransaction(false);
	return { success: true };
}

export function recomputeParametersAndConstraints(
	sketch: SketchDocument,
	pushHistory = false
): {
	success: boolean;
	errors: Map<string, string>;
} {
	const { values, errors, applyUpdates } = prepareParameterUpdates(sketch, sketch.getAllParameters(), new Map());
	if (errors.size) return { success: false, errors };
	if (pushHistory) sketch.pushHistory();
	for (const [name, value] of values) sketch.parameters.get(name)!.value = value;
	applyUpdates();
	sketch.solve();
	if (!sketch.isInTransaction()) sketch.notify();
	return { success: errors.size === 0, errors };
}
