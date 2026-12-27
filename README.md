# SVG Sketcher

SVG Sketcher is a parametric 2D CAD editor that runs in your browser. Drag a point or change a dimension and the solver updates the drawing to satisfy its constraints. Save the sketch as an SVG and reopen it later with its dimensions, constraints, and named parameters intact.

**[Open the live demo](https://damir3.github.io/SVGSketcher/)** · [Chainring example](./samples/chainring.svg) · [Quick Start](#quick-start)

![A fully constrained chainring in SVG Sketcher, with dimensions on the canvas and the selected line’s constraints in the inspector](./docs/screenshot.png)

## Quick Start

**[Open the live demo](https://damir3.github.io/SVGSketcher/)** or follow the steps below to run SVG Sketcher locally.

First time setting up the project? See [Prerequisites](#prerequisites).

1. From the repository root, run `npm ci` to install dependencies.
2. Run `npm run build:kernel && npm run dev`, then open the local URL printed by Vite.
3. Drag [`samples/chainring.svg`](./samples/chainring.svg) from the repository onto the canvas to open an editable chainring sketch.

## Features

- **Drawing.** Create points, lines, rectangles, regular polygons, circles, arcs, ellipses, elliptical arcs, and straight or curved slots. Start a line at its midpoint, round a rectangle’s corners, or construct a circle tangent to two or three lines.
- **Splines and text.** Draw a spline through fit points or shape it with a control polygon. Place text in a box or along a path.
- **Editing.** Trim, extend, or break curves. Add fillets and chamfers, or offset a connected chain on one or both sides. Use **Transform / Copy** to move, rotate, or scale a selection while optionally keeping the original.
- **Patterns and symmetry.** Mirror geometry or repeat it in a circular or rectangular pattern. Suppress individual copies to leave gaps in a pattern.
- **Constraints.** Fix geometry, join points, or attach a point to a curve or midpoint. Constrain orientation, parallelism, perpendicularity, collinearity, tangency, concentricity, symmetry, and equal lengths or radii. Use the axes and origin as references.
- **Dimensions and parameters.** Set distances, angles, radii, and diameters. Define a parameter such as `width` under **Edit → Parameters…**, then use `width / 2` in a dimension. Changing `width` updates every dimension that depends on it.
- **Workspace.** Select by dragging a box, snap to geometry, and switch between solid and engineering lines. The **View** menu controls the grid, closed-region fills, constraint badges, dimension labels, and light or dark theme.
- **AI agents.** Let any AI agent that controls your browser or supports [MCP](https://modelcontextprotocol.io) [draw and edit in the open sketch](#connect-an-ai-agent). Over MCP, an agent can also work on files without a browser.

### SVG, DXF, and image tracing

Open an SVG to turn supported shapes and paths into sketch geometry. When saving, choose the units, line width, and which layers appear in the artwork. For example, you can hide dimensions in the exported drawing and still edit them when you reopen the file in SVG Sketcher. The SVG metadata also stores the viewport.

Choose **File → Export DXF…** to pass a drawing to CAD, laser cutting, or CNC software. Lines, arcs, ellipses, and splines stay true curves, and text becomes outlines on its own layer. Engineering lines go to separate layers. DXF has no place for constraints, dimensions, and parameters, so keep the SVG as your working file.

Open a DXF the same way as an SVG. The import reads lines, circles, arcs, ellipses, polylines, splines, points, and blocks, and converts the units of the file to millimeters. Hatches, text, and dimensions are left out, and a message lists what was skipped. Binary DXF is not supported.

To open an SVG or DXF from the web, choose **File → Open from Link…**. A link to the page of a file on GitHub works too. The browser gets the file only if its site lets other sites read it. If not, download the file and open it from your computer.

Choose **File → Add Image…** to place a reference image, or **File → Add Image from Link…** for one from the web. Adjust its size and opacity, then choose **Convert to Primitives** to preview the trace. Use **Outline** for the boundaries of filled shapes or **Centerline** for the middle of each stroke.

The SVG links to reference images by filename. Keep them next to the SVG for viewing in other apps. When you reopen the sketch in SVG Sketcher, use **Replace Image** to reconnect each local file or **From Link…** to get it from the web, or ask a connected AI agent to do it.

## Shortcuts

| Action | Keys or gesture |
| --- | --- |
| Point, line, rectangle, polygon | `P`, `L`, `R`, `G` |
| Circle, arc, ellipse, spline | `C`, `A`, `E`, `S` |
| Choose a tool variant | `Alt` + its number (e.g. `Alt+2` for Midpoint Line with Line active) |
| Toggle construction mode | `X` |
| Trim, break, offset, mirror | `T`, `B`, `O`, `M` |
| Dimension, coincident, horizontal/vertical, fix | `D`, `I`, `H`, `F` |
| Cancel the current action or return to Select when the tool is idle | `Esc` or right-click |
| Pan, zoom, fit sketch or selection | Right-drag, scroll, `Z` |
| Show or hide constraints, dimensions, grid | `Shift+C`, `Shift+D`, `Shift+G` |
| Temporarily bypass snapping | Hold `Ctrl` |
| Open, save, save as, export DXF, edit parameters | `Ctrl+O`, `Ctrl+S`, `Ctrl+Shift+S`, `Ctrl+E`, `Ctrl+P` |
| Rename the selected curve, point, or text | `F2` |
| Undo, redo | `Ctrl+Z`, `Ctrl+Shift+Z` |

On macOS, use `⌘` for `Ctrl` and `Option` for `Alt`.

## Sketching tips

### Inspect constraints and degrees of freedom

Hover over geometry to highlight related measurements, or hover over a constraint badge to see the objects it connects. In the inspector, edit values inline, and follow **Center** to inspect the center of a circle, arc, ellipse, or elliptical arc. To name the selected curve, point, or text, click its title in the inspector or press `F2`. Each name can be used once in a sketch, and an empty one brings back the ID.

Click the **DoF** badge in the footer to see how the sketch can still move. Purple arrows show how points can slide or rotate. Orange arrows mark adjustable radii. Linked points can share a degree of freedom, so several arrows may represent a single DoF.

### Snapping and automatic constraints

The magnet button toggles grid snapping and alignment guides. Snaps to points, curves, and axes stay active. To hide the grid itself, use **View → Grid**.

Choose which constraints to add automatically under **File → Settings…**. The browser remembers your choices. All automatic constraints except **Equal** are enabled by default. Constraints that define a shape are always added.

Look for a triangle at a segment or circular arc midpoint, an X at a curve intersection, or a diamond at a circle or ellipse quadrant. Placing a point there adds constraints that follow the geometry. Existing vertices take priority.

**Smart Alignment** draws dashed guides from visible vertices and centers when you place a point, a line endpoint, a circle center, or an arc center or endpoint. Click on a guide to add Horizontal or Vertical. At a crossing, the new point follows the X coordinate of one source and the Y coordinate of the other. When only the sweep of an arc is free, one guide locates the endpoint on its circle. Direct snaps to geometry and locked dimensions take priority.

When drawing a line, a highlighted segment and a ∥ or ⊥ marker indicate a parallel or perpendicular constraint. Click or press Enter to accept it. A locked length is preserved, and a locked angle overrides direction snapping. To drop a perpendicular onto a segment, move the cursor near the foot of the perpendicular on that segment.

With **Equal** turned on in Settings, an **=** marker matches the length of the highlighted segment. The Equal constraint keeps the lengths linked when you edit the sketch. Lock the length to enter your own value.

When placing the center of a circle or arc, click a highlighted center marked **◎** to add Concentric. The centers move together until you remove the constraint. With **Equal** turned on in Settings, **=** matches the radius of a highlighted circle or arc. Click or press Enter to add Equal Radius. A locked dimension or a snap to an existing vertex takes priority.

Move beyond either end of a segment to see its dashed extension. Start or finish a line on the guide to attach that point with Point on Line. The original segment stays the same length.

### Tangent lines

To draw a tangent from an external point, move the cursor near either point of tangency on a circle or circular arc. To start on the curve, click it first and move in either tangential direction. A small circle touching a line marks the tangent snap. Only contacts on the visible sweep of an arc are offered.

For a common tangent, click near the desired contact on the first circle, then hover near a contact on the second. Choose the same side for an external tangent or opposite sides for an internal tangent. Two tangent markers show the exact contacts. Click or press Enter to attach both ends. The first contact can slide along the curve during preview. Existing vertices keep their position.

### Measuring circles and arcs

With **Dimension**, pick the outlines of two circles or circular arcs to measure the distance between their centers. For two circles, move near the line of centers in the gap to measure clearance, or past either center to measure the outside span. Move away from the gap between the centers for center distance. Press Tab or Shift+Tab to cycle through the available measurements and keep your choice while placing the label. Click to place it.

Touching and intersecting circles have no positive gap. For nested circles, measure the clearance on the narrow side or dimension the outer circle directly for its diameter. Concentric circles and arcs keep their radial distance dimension.

### Breaking and extending curves

Use **Break** to split a line or circular arc at the intersections bounding the clicked section. The pieces share endpoints. Line pieces stay collinear, and arc pieces share a center and radius. A length or sweep dimension still measures the original span. Tangencies follow the pieces containing their contact points.

With **Extend**, click near the end you want to extend. A shared vertex stays in place on the extended curve. If a line's length comes from an expression, the expression still controls the distance between the original endpoints. Closing an arc into a circle keeps its radius dimension and tangencies.

## Connect an AI agent

An AI agent that controls your browser can draw and edit in the live demo. There is nothing to install or build:

1. Open the [live demo](https://damir3.github.io/SVGSketcher/) in the browser that the agent controls.
2. Tell the agent what to draw, for example: “Run `svgSketcher.help()` on this page, then draw a 60 × 40 mm plate with a 12 mm hole in the middle.”

You see each change as it is made, and **Undo** takes it back like your own. The agent can open drawings and add images by a link. Files on your computer stay up to you.

To let the agent open and save local files, [connect the MCP server with `npx`](./docs/ai-agents.md#mcp-server). It can also work without a browser.

The optional [SVG Sketcher skill](./skills/svg-sketcher/SKILL.md) teaches an agent to build constrained sketches, verify dimensions and keep the editable SVG alongside a DXF. See the [installation guide](./docs/ai-agents.md#svg-sketcher-skill).

## Development

### Prerequisites

- Install [Node.js](https://nodejs.org/en/download) with npm. The project’s CI uses Node.js 20.
- Install [Rust](https://rustup.rs/) 1.88 or later via rustup to get the Rust compiler and Cargo.

Then install the WebAssembly target and the project’s pinned version of `wasm-bindgen`.

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.105 --locked
```

Follow [Quick Start](#quick-start) for the initial setup. For subsequent sessions, run `npm run dev`. Rebuild the kernel with `npm run build:kernel` after changing Rust code.

### Builds and tests

```bash
npm run check          # types, formatting, and editor tests
npm run test:rust      # kernel tests
npm run build:wasm     # kernel and production app, in dist/
```

More in the guides to the [Rust kernel](./docs/rust-kernel.md), the [benchmarks](./benchmarks/README.md), and the [MCP server](./docs/ai-agents.md#build-and-test).

## License

The SVG Sketcher editor remains under [Apache License 2.0](./LICENSE). Bundled third-party components retain their own licenses.

The [MCP server](./mcp/LICENSE) and [agent skill](./skills/svg-sketcher/LICENSE) are source available under the MirCAD Agent Tools License 1.0 (MATL-1.0).

Personal use, internal business use, paid design work and sales of the resulting designs or products are royalty-free. Commercial redistribution, hosted access for paying customers and paid integrations specifically targeting these tools require a separate written license. This includes paid skills that call a separately installed server, even as an optional dependency. The provider obtains the license. End users need no additional license for otherwise permitted use.

For commercial licensing, contact [Damir Sagidullin](mailto:damir3@gmail.com).
