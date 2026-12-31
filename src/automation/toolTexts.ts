/** What an agent reads about the tools that it has both over the MCP server and on the page. */
export const toolTexts = {
	get_sketch: {
		title: 'Read the sketch',
		description:
			'The contents of the sketch by the IDs and names that edits take: parameters, curves with their points, dimensions, other constraints, and the closed areas (regions) with a point in each. ' +
			'free marks a curve that can still move. approxArea is close, not exact. sheet is the paper of an engineering drawing, with what its title block says and its detail views. symbols are surface finishes, tolerances and datums.',
	},
	measure: {
		title: 'Measure',
		description:
			'Measurements of one or two targets: the length and angle of a line, the length, radius and center of a round curve, the approximate area of a region. ' +
			'For two targets also the shortest distance and where it is, the distance between centers, and the angle between lines.',
	},
	check_sketch: {
		title: 'Check the sketch',
		description:
			'Looks for what may be wrong with the drawing, and changes nothing. clean is true when there is nothing; else it lists only what it found: ' +
			'conflict, the fewest constraints that cannot hold together, of which one has to go; ' +
			'redundant, constraints that can all be removed without anything getting free; ' +
			'openEnds, ends of curves that touch no other curve, with the curve that nearly does; ' +
			'notJoined, points at one place, or nearly, that nothing holds together; ' +
			'overlapping, pairs of curves that lie on each other; collapsed, curves without a length; ' +
			'crowdedLabels, dimensions and leaders whose text lies on something. free has the curves that can still move. ' +
			'An open end or an overlap can be meant so: tell the user what you found, and ask before you mend what the user drew.',
	},
	describe_commands: {
		title: 'How to edit',
		description:
			'What edit_sketch can do: its operations, all curves and constraints with their fields, how to name things, and an example. Read it once before the first edit.',
	},
	edit_sketch: {
		title: 'Edit the sketch',
		description: (undone: string) =>
			`Makes a list of operations in order, as one step that ${undone}. If one of them cannot be done, or the constraints contradict each other, nothing is changed and the error says which one it was. ` +
			'Returns the IDs of what you named with "as", what was created, removed and moved, the regions, the degrees of freedom left, and the new version.',
	},
	undo_redo: {
		title: 'Undo or redo',
		description: (withUser: boolean) =>
			'Takes back your latest changes of the sketch, or makes them again.' +
			(withUser ? ' Stops at a change that the user made, unless includeUser is set: ask the user first.' : ''),
	},
	new_sketch: {
		title: 'New sketch',
		description: (keepsChanges: string) =>
			`Starts an empty sketch in place of the open one, and ends its undo history. ${keepsChanges}`,
	},
} as const;

/** What an agent reads about the fields of these tools. */
export const fieldTexts = {
	include: 'All sections by default. Ask for less of a large sketch.',
	ids: 'Only these curves and points, by ID or name, and the constraints on them.',
	curve: 'The name or the ID of a curve or a point.',
	place: 'A place, [x, y].',
	region: 'The closed area around this place. Only on its own.',
	near: 'How far apart, in mm, two things may be that should perhaps meet. It goes by the size of the drawing, its shortest curve and its smallest dimension when left out, up to 1.',
	expectedVersion:
		'The version from get_sketch, get_status or the last edit. If the sketch has changed since, the edit is refused.',
	label: 'What the edit does, in a few words, for the user: "Add mounting holes".',
	dryRun: 'Try the edit and report the result, without changing the sketch.',
	includeUser: 'Also go through changes that the user made.',
} as const;

/** What happens to unsaved changes where there is a user to ask. */
export const asksUser =
	'If the open sketch has unsaved changes, SVG Sketcher asks the user, and the answer is needs_user: tell them, wait, and look with get_status.';
