# AI agents

There are two ways to let an AI agent work with the sketch open in SVG Sketcher:

- An agent that controls your browser and can run scripts in a page works [in the page itself](#work-in-the-page-without-a-server). There is nothing to install, but files on your computer stay up to you.
- An agent on the same computer that supports [MCP](https://modelcontextprotocol.io) works [through a server](#mcp-server). It can also open and write files, place images, and take pictures of the sketch.

SVG Sketcher itself sends the sketch nowhere, but the agent's provider receives what the agent reads.

An edit is one step of Undo. If any part of it cannot be done, or the constraints contradict each other, nothing changes, and the agent is told which constraints stand in the way. The agent cannot change anything while you are drawing, typing a value, or have a dialog open. It cannot convert images to primitives, or change the settings of an existing pattern.

## Work in the page without a server

Open SVG Sketcher in the browser that the agent controls, and ask it to run `svgSketcher.help()` on the page. That tells it which tools there are and how to call them:

```js
await svgSketcher.call('get_status');
await svgSketcher.call('measure', { targets: ['Line-1'] });
```

The tools are `get_status`, `get_sketch`, `measure`, `check_sketch`, `describe_commands`, `edit_sketch`, `undo_redo`, `new_sketch`, and `open_file`. The agent looks at the page itself instead of using `screenshot`. It can open an SVG or DXF and place an image by a link, if the site of the file lets other sites read it. It cannot open or write files on your computer: open, save, and export them yourself, and add a reference image with **File → Add Image…**. The agent can then move the image into place. This way needs no connection code, because an agent that controls the browser can use the page like you do.

The page also offers the same tools through [WebMCP](https://developer.chrome.com/docs/ai/webmcp), a way for browser agents to find the tools of a page. It is experimental: in Chrome, turn on `chrome://flags/#enable-webmcp-testing`. Without WebMCP, `svgSketcher` works all the same.

## SVG Sketcher skill

The [skill](../skills/svg-sketcher/SKILL.md) works with either connection. It guides the agent through sketching and verification. You still need an agent that can run scripts in the page or use the MCP server.

Copy the `skills/svg-sketcher` folder into your agent's skills directory. These commands install it for Codex from the repository root on macOS or Linux.

```bash
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
cp -R skills/svg-sketcher "${CODEX_HOME:-$HOME/.codex}/skills/"
```

Start a new conversation and try “Use $svg-sketcher to draw a 60 × 40 mm plate with a centered Ø12 mm hole. Make the width adjustable.” Then ask for an 80 mm width and check that the hole follows.

## MCP server

Use Node.js 20 or later with npm. Your MCP client starts the server over standard input and output. Choose one of two modes.

- **In Chrome**, the agent works in the [live editor](https://damir3.github.io/SVGSketcher/). Follow [Connection](#connection) below.
- **Without a browser**, add `--headless`. The agent works on files immediately. See [Work without a browser](#work-without-a-browser) for limitations.

### Run with npx

The MCP server and agent skill use [MATL-1.0](../README.md#license). Review the terms before distributing either tool or selling an integration.

The [npm package](https://www.npmjs.com/package/svg-sketcher-mcp) includes the geometry kernel. You can use it without a checkout or a local build. Add the following server to your MCP client.

```json
{
  "mcpServers": {
    "svg-sketcher": {
      "command": "npx",
      "args": ["-y", "svg-sketcher-mcp@0.2.1"]
    }
  }
}
```

For Codex, run this command to work in the live editor.

```bash
codex mcp add svg-sketcher -- npx -y svg-sketcher-mcp@0.2.1
```

To work on files without a browser, use this command instead.

```bash
codex mcp add svg-sketcher -- npx -y svg-sketcher-mcp@0.2.1 --headless
```

### Run from source

You can build the server for the live editor without Rust.

```bash
git clone https://github.com/damir3/SVGSketcher.git
cd SVGSketcher
npm ci && npm --prefix mcp ci && npm --prefix mcp run build
```

Use `node` as the command and the absolute path to `mcp/dist/svg-sketcher-mcp.mjs` as its first argument. For headless use, build the kernel first as described in [Build and test](#build-and-test).

### Connection

The agent gives you a link to open, or a code for **File → Connect Agent…** in a tab that is already open. SVG Sketcher asks before it connects. The agent button in the header shows the connection. Click it to see the agent's latest changes or to disconnect.

Chrome guards your computer from sites on the web, so the live demo connects only after you allow it to access other apps and services on this device. If you chose otherwise before, change it in the settings of the site, next to its address. A local copy of the app needs no permission.

### Local copy of the app

Set up the project as described in [Quick Start](../README.md#quick-start), build the server with `npm --prefix mcp ci && npm --prefix mcp run build`, and start SVG Sketcher with `npm run dev`. Pass `--app http://localhost:5173/` to connect to the development server.

Agents that read [`.mcp.json`](../.mcp.json) from the folder they are started in find the server by themselves when you start them in the repository.

### Options

Add them to the arguments of the server.

| Option | Purpose |
| --- | --- |
| `--app <url>` | Where SVG Sketcher is served. The default is `https://damir3.github.io/SVGSketcher/`. |
| `--root <folder>` | A folder whose files the agent may open and write. Repeat it for more folders. |
| `--headless [file]` | Work [without a browser](#work-without-a-browser). |
| `--local-links` | Let the agent also open links to this computer and its network. |
| `--pairing <file>` | Where the port and the token are kept. The default is `~/.svg-sketcher/mcp.json`. |

### Tools

- `get_status` reports the open sketch, its unsaved changes, and its degrees of freedom.
- `get_sketch` describes the curves, points, constraints, parameters, and closed regions.
- `measure` gives exact sizes, distances, and angles, and the areas of closed regions.
- `screenshot` returns a picture of the whole sketch, the current view, or a chosen area.
- `check_sketch` looks for what may be wrong: open contours, points that only seem to meet, redundant or contradicting constraints, curves on top of each other, and labels that are hard to read. It changes nothing.
- `describe_commands` explains to the agent how to write an edit, with an example.
- `edit_sketch` draws curves with constraints and dimensions, writes texts, and changes dimensions, parameters, and line types. It can move the label of a dimension, or arrange the dimensions so that they do not cover the drawing or each other. It can write a note around the value of a dimension, such as `2×R8`, and add leaders: notes with an arrow to a curve or a point. It can draw center marks and centerlines, which follow the curves and are exported to SVG and DXF. It can also trim, extend, break, fillet, chamfer, offset, transform, mirror, and repeat curves in a pattern, or remove them. It can put a picture from a file or a link under the drawing, to redraw it or to compare the sketch with it: two places of the picture and their coordinates give its scale and position. It can name curves, points, constraints, and texts, and use these names and yours in later edits. The agent can also try an edit without making it, and get a picture of what would come of it. For an engineering drawing on paper, it can add a sheet with a title block, hatching, surface finish symbols, geometric tolerances, datums, and detail views.
- `undo_redo` takes the agent's own changes back, or makes them again.
- `new_sketch` starts an empty sketch.
- `open_file` opens an SVG or DXF file, from a folder or by a link.
- `save_copy` writes an SVG that opens for editing again.
- `export_drawing` writes a plain SVG or a DXF for other programs, on the drawing sheet if you ask for it.

### Access and files

The server accepts connections only from this computer, only from SVG Sketcher's own addresses, and only with the token in the link. It keeps the port and the token in `~/.svg-sketcher/mcp.json`.

The agent opens and writes files only in the folder the server was started in. With `.mcp.json` that is the repository. To allow other folders instead, use `--root <folder>`. A server started in your home folder or above it may use no files until you add one.

The agent can also open drawings and images by an `http` or `https` link. The server gets the file itself, so the site does not need to let other sites read it. It sends no cookies or passwords, so files behind a sign-in are out of reach. It takes only SVG, DXF, and image files, up to 64 MB. Links to your computer and its network are refused, unless you add `--local-links`.

The agent replaces a file only if it asks for that explicitly. If your sketch has unsaved changes, SVG Sketcher asks you before the agent opens another one or starts a new one.

### Work without a browser

With `--headless`, the server keeps the sketch itself, and no SVG Sketcher tab is needed. Name an SVG or DXF file or a link to one to start with, or none for an empty sketch. From the root of this repository:

```bash
node mcp/dist/svg-sketcher-mcp.mjs --headless samples/chainring.svg --root samples
```

The agent has the same tools, except `screenshot`, and it gets no picture of an edit that it tries. It cannot place image files, or draw dimensions in an exported SVG. Only `save_copy` keeps its work: what is in no file is lost when the server stops. The server may read the file you name even if it is not in a `--root` folder. For Arial, Times New Roman and Courier New, the server uses Liberation Sans, Serif and Mono, so letter outlines can differ from those of the fonts on your computer. In an SVG, any other font is replaced by Liberation Sans. In a DXF, text in it is left out. The agent is told in both cases.

The build copies the geometry kernel into the server. After `npm run build:kernel`, build the server again. Without a kernel it is built for work with a tab only.

### Build and test

For a complete build, follow the [development prerequisites](../README.md#prerequisites), then run these commands from the repository root.

```bash
npm ci
npm --prefix mcp ci
npm run build:kernel
npm --prefix mcp run build
npm --prefix mcp test
npm --prefix mcp run test:package
(cd mcp && npm pack --pack-destination dist)
```

The last command writes the archive to `mcp/dist/`. Packaging requires a compiled kernel. The package test runs the archive with `npx` offline in a temporary folder and checks the example from the skill. To try a local build in your client, replace `svg-sketcher-mcp@0.2.1` with `file:/absolute/path/svg-sketcher-mcp-0.2.1.tgz`.

### Release the MCP server

Only a stable tag of the form `mcp-vX.Y.Z` starts [publication](../.github/workflows/publish-mcp.yml). Ordinary pushes to `main` keep the current npm version. Group related changes into one release. Bump the package version when users need an updated server, geometry kernel or bundled skill.

For a patch release, start from an up-to-date `main` with a clean working tree. Choose `minor` or `major` instead of `patch` when appropriate.

```bash
(cd mcp && npm version patch --no-git-tag-version)
version="$(node -p "require('./mcp/package.json').version")"
tag="mcp-v$version"
git add mcp/package.json mcp/package-lock.json
git commit -m "chore(mcp): release $version"
git tag "$tag"
git push --atomic origin main "$tag"
```

The tag must match `mcp/package.json`. GitHub Actions runs the kernel, editor and MCP tests, then publishes the tested archive with provenance. Only the publish job can request an OIDC token. The npm trusted publisher points to `damir3/SVGSketcher` and `publish-mcp.yml`. Keep that setting in sync if the repository or workflow is renamed.
