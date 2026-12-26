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

Choose **File → Add Image…** to place a reference image. Adjust its size and opacity, then choose **Convert to Primitives** to preview the trace. Use **Outline** for the boundaries of filled shapes or **Centerline** for the middle of each stroke.

The SVG links to reference images by filename. Keep them next to the SVG for viewing in other apps. When you reopen the sketch in SVG Sketcher, use **Replace Image** to reconnect each local file, or ask a connected AI agent to do it.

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
| Temporarily bypass snapping | Hold `Ctrl` |
| Open, save, edit parameters | `Ctrl+O`, `Ctrl+S`, `Ctrl+P` |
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

There are two ways to let an agent work with the sketch open in SVG Sketcher:

- An AI agent that controls your browser and can run scripts in a page works [in the page itself](#work-in-the-page-without-a-server). There is nothing to install, and it works in the [live demo](https://damir3.github.io/SVGSketcher/) too. Files stay up to you.
- An AI agent on the same computer that supports [MCP](https://modelcontextprotocol.io) works [through a server](#set-up-the-server). It can also open and write files, place images, and take pictures of the sketch.

The server gives the agent these tools:

- `get_status` reports the open sketch, its unsaved changes, and its degrees of freedom.
- `get_sketch` describes the curves, points, constraints, parameters, and closed regions.
- `measure` gives exact sizes, distances, and angles, and the areas of closed regions.
- `screenshot` returns a picture of the whole sketch, the current view, or a chosen area.
- `check_sketch` looks for what may be wrong: open contours, points that only seem to meet, redundant or contradicting constraints, curves on top of each other, and labels that are hard to read. It changes nothing.
- `describe_commands` explains to the agent how to write an edit, with an example.
- `edit_sketch` draws curves with constraints and dimensions, writes texts, and changes dimensions, parameters, and line types. It can move the label of a dimension, or arrange the dimensions so that they do not cover the drawing or each other. It can write a note around the value of a dimension, such as `2×R8`, and add leaders: notes with an arrow to a curve or a point. It can draw center marks and centerlines, which follow the curves and are exported to SVG and DXF. It can also trim, extend, break, fillet, chamfer, offset, transform, mirror, and repeat curves in a pattern, or remove them. It can put a picture from a file under the drawing, to redraw it or to compare the sketch with it: two places of the picture and their coordinates give its scale and position. It can name curves, points, constraints, and texts, and use these names and yours in later edits. The agent can also try an edit without making it, and get a picture of what would come of it.
- `undo_redo` takes the agent's own changes back, or makes them again.
- `new_sketch` starts an empty sketch.
- `open_file` opens an SVG or DXF file.
- `save_copy` writes an SVG that opens for editing again.
- `export_drawing` writes a plain SVG or a DXF for other programs.

An edit is one step of Undo. If any part of it cannot be done, or the constraints contradict each other, nothing changes, and the agent is told which constraints stand in the way. The agent cannot change anything while you are drawing, typing a value, or have a dialog open. It cannot convert images to primitives, or change the settings of an existing pattern.

### Work in the page without a server

Open SVG Sketcher in the browser that the agent controls, and ask it to run `svgSketcher.help()` on the page. That tells it which tools there are and how to call them:

```js
await svgSketcher.call('get_status');
await svgSketcher.call('measure', { targets: ['Line-1'] });
```

The tools are `get_status`, `get_sketch`, `measure`, `check_sketch`, `describe_commands`, `edit_sketch`, `undo_redo`, and `new_sketch`. The agent looks at the page itself instead of using `screenshot`. It cannot open or write files: open, save, and export them yourself, and add a reference image with **File → Add Image…**. The agent can then move the image into place. This way needs no connection code, because an agent that controls the browser can use the page like you do.

SVG Sketcher sends the sketch nowhere, but the agent's provider receives what the agent reads.

The page also offers the same tools through [WebMCP](https://developer.chrome.com/docs/ai/webmcp), a way for browser agents to find the tools of a page. It is experimental: in Chrome, turn on `chrome://flags/#enable-webmcp-testing`. Without WebMCP, `svgSketcher` works all the same.

### Set up the server

You need Node.js 20 or later. From the repository root, install the dependencies and build the kernel as described in [Quick Start](#quick-start), then build the server:

```bash
cd mcp
npm ci
npm run build
```

Then add the server to your AI agent: the command is `node`, and its argument is the full path of `mcp/dist/svg-sketcher-mcp.mjs`. Agents that read [`.mcp.json`](./.mcp.json) from the folder they are started in find the server by themselves when you start them in the repository.

Start SVG Sketcher with `npm run dev` and ask the agent for the SVG Sketcher status. It gives you a link to open, or a code for **File → Connect Agent…** in a tab that is already open. SVG Sketcher asks before it connects. The agent button in the header shows the connection. Click it to see the agent's latest changes or to disconnect. If SVG Sketcher runs at another address, add `--app <url>` to the server's arguments. To use the live demo, paste the code there, or add `--app https://damir3.github.io/SVGSketcher/`. Chrome then asks whether the site may access other apps and services on this device: allow it.

### Access and files

The server accepts connections only from this computer, only from SVG Sketcher's own addresses, and only with the token in the link. It keeps the port and the token in `~/.svg-sketcher/mcp.json`.

The agent opens and writes files only in the folder the server was started in. With `.mcp.json` that is the repository. To allow other folders instead, add `--root <folder>` to the server's arguments, once for each. A server started in your home folder or above it may use no files until you add one.

The agent replaces a file only if it asks for that explicitly. If your sketch has unsaved changes, SVG Sketcher asks you before the agent opens another one or starts a new one.

### Work without a browser

With `--headless`, the server keeps the sketch itself, and no SVG Sketcher tab is needed. Name an SVG or DXF file to start with, or none for an empty sketch. From the repository root:

```bash
node mcp/dist/svg-sketcher-mcp.mjs --headless samples/chainring.svg --root samples
```

The agent has the same tools, except `screenshot`, and it gets no picture of an edit that it tries. It cannot place image files, or draw dimensions in an exported SVG. Only `save_copy` keeps its work: what is in no file is lost when the server stops. The server may read the file you name even if it is not in a `--root` folder. Text uses the fonts that come with SVG Sketcher: Arial, Times New Roman, and Courier New. In an SVG, any other font is replaced by Arial. In a DXF, text in it is left out. The agent is told in both cases.

The build copies the geometry kernel into the server. After `npm run build:kernel`, build the server again. Without a kernel it is built for work with a tab only.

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

| Command | Purpose |
| --- | --- |
| `npm run build` | Build the production app using the existing WebAssembly kernel. |
| `npm run build:wasm` | Rebuild both the kernel and the production app. |
| `npm test` | Run the editor tests against the compiled kernel. |
| `npm run test:rust` | Run the Rust workspace tests. |
| `npm run check` | Check TypeScript types and formatting, check Rust formatting, and run the editor tests. |
| `npm --prefix mcp run build` | Check the types of the MCP server and build it. |
| `npm --prefix mcp test` | Run the tests of the MCP server. Those without a browser need a compiled kernel. |

See the [Rust kernel guide](./docs/rust-kernel.md) for setup and verification, and the [benchmark guide](./benchmarks/README.md) for performance measurements on reproducible scenes.

## Embedding

Call [`startSketcher`](./src/app.ts) after mounting the `#app` element. The optional `onReady` callback provides the sketch, canvas, viewport, and methods to set the sketch name and supply fixed reference geometry for snapping and region display.

Pass a `projectionHost` to enable **Project** (`U`). The host handles hover and pick events so users can project model edges and points into the sketch as fixed references. Embedded editors default to **Export SVG…**. The standalone app uses `svgAction: 'save'` for **Save…**.

## License

This project is licensed under the [Apache License 2.0](./LICENSE).
