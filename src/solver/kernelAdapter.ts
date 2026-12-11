import {
	SolverEvaluation,
	type KernelSolve,
	type KernelSolveResult,
	type KernelSolverOptions,
} from '../kernel/solverTypes';
import type { ParamManager } from './solver';
import type { IConstraint, SolveCallOptions, SolverResult } from './types';
import { compileNativeConstraints } from './nativeConstraints';
import { exactCoordinates } from './exactCoordinates';
import { checkConstraints } from './constraintInspection';

/** Compile supported formulas once; retain JS evaluation only for remaining constraints. */
export function solveWithKernel(
	manager: ParamManager,
	constraints: IConstraint[],
	callOptions: SolveCallOptions,
	options: KernelSolverOptions,
	solve: KernelSolve
): SolverResult {
	manager.prepare(callOptions.lockedParams);
	const free = manager.getFreeParams();
	const values = manager.getCurrentValues();
	const exact = exactCoordinates(constraints, values, free, callOptions.paramStiffness);
	const initial = exact?.initial ?? manager.getStateVector();
	const indices = exact?.indices ?? manager.getIndices();
	const n = initial.length;
	exact?.applyToMap(initial);
	const hard = constraints.filter(c => !c.isSoft);
	const count = (items: IConstraint[]) => items.reduce((sum, c) => sum + c.getEquationsCount(), 0);
	const equationsCount = count(constraints),
		hardEquationsCount = count(hard);
	const compiled = compileNativeConstraints(constraints, values, indices);
	const runSolver = () =>
		solve(
			{
				values: initial,
				stiffness: exact?.stiffness ?? Float64Array.from(free, p => callOptions.paramStiffness?.get(p.id) ?? 1),
				lowerBounds: exact?.lowerBounds ?? Float64Array.from(free, p => p.min ?? -Infinity),
				equationsCount,
				hardEquationsCount,
				skipDoF: !!callOptions.skipDoF,
				options,
				nativeConstraints: compiled.data,
			},
			(state, mode) => {
				if (exact) exact.applyToMap(state);
				else manager.applyToMap(values, state);
				if (mode === SolverEvaluation.Commit) {
					if (exact) exact.commit(state);
					else manager.applyStateVector(state);
					return new Float64Array();
				}
				const hardOnly = mode === SolverEvaluation.HardResiduals || mode === SolverEvaluation.HardJacobian;
				const items = hardOnly ? compiled.fallbackHard : compiled.fallbackAll;
				const m = hardOnly ? hardEquationsCount : equationsCount;
				const residuals = mode !== SolverEvaluation.HardJacobian;
				const jacobian = mode === SolverEvaluation.Linearization || mode === SolverEvaluation.HardJacobian;
				const output = new Float64Array((residuals ? m : 0) + (jacobian ? m * n : 0));
				const jacobianOffset = residuals ? m : 0;
				for (const { constraint, row } of items) {
					if (residuals) output.set(constraint.evaluate(values), row);
					if (jacobian) {
						for (const entry of constraint.jacobian(indices, row, values)) {
							// Repeated references must accumulate, e.g. two lines sharing an endpoint.
							output[jacobianOffset + entry.row * n + entry.col] += entry.val;
						}
					}
				}
				return output;
			}
		);
	// The numerical kernel early-outs when there are no variables. Check the remaining
	// equations ourselves when exact constraints have anchored the whole system.
	const result = exact && n === 0 ? solveAnchored(constraints, hard, values, initial) : runSolver();
	if (exact && result.status !== 'OVER_CONSTRAINED') exact.commit(result.values, true);
	const constrainedParams = new Set<string>();
	if (!callOptions.skipDoF) {
		const fixedColumns = new Set(result.constrainedIndices);
		for (const id of values.keys()) {
			const index = indices.get(id);
			if (index === undefined || fixedColumns.has(index)) constrainedParams.add(id);
		}
	}
	return {
		status: result.status,
		iterations: result.iterations,
		initialError: result.initialError,
		finalError: result.finalError,
		degreesOfFreedom: result.degreesOfFreedom,
		constrainedParams,
		freeParametersCount: n,
		equationsCount,
	};
}

function solveAnchored(
	constraints: IConstraint[],
	hard: IConstraint[],
	values: Map<string, number>,
	state: Float64Array
): KernelSolveResult {
	const checked = checkConstraints(hard, values);
	const error = hard.length === constraints.length ? checked.error : checkConstraints(constraints, values).error;
	return {
		status:
			!checked.satisfied || !Number.isFinite(error) || !Number.isFinite(checked.error) || checked.error > 1e-2
				? 'OVER_CONSTRAINED'
				: 'CONVERGED',
		iterations: 0,
		initialError: error,
		finalError: error,
		degreesOfFreedom: 0,
		values: state,
		constrainedIndices: [],
	};
}
