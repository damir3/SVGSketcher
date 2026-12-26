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

## MCP server

The server runs on your computer and connects an agent that supports MCP to SVG Sketcher in your browser. To use it with the [live demo](https://damir3.github.io/SVGSketcher/), you need [Node.js](https://nodejs.org/en/download) 20 or later and Chrome.

1. Download and build the server that connects the two:

   ```bash
   git clone https://github.com/damir3/SVGSketcher.git
   cd SVGSketcher
   npm ci && npm --prefix mcp ci && npm --prefix mcp run build
   ```

2. Add the server to your agent, with the full path of your copy. Many agents take this form:

   ```json
   {
     "mcpServers": {
       "svg-sketcher": {
         "command": "node",
         "args": [
           "/full/path/to/SVGSketcher/mcp/dist/svg-sketcher-mcp.mjs",
           "--app", "https://damir3.github.io/SVGSketcher/"
         ]
       }
     }
   }
   ```

3. Ask the agent to connect to SVG Sketcher. Open the link it gives you in Chrome and click **Connect**. If Chrome asks whether the site may access other apps and services on this device, allow it.

This needs no Rust: the geometry kernel is only for [work without a browser](#work-without-a-browser) and for a local copy of the app.

### Connection

The agent gives you a link to open, or a code for **File → Connect Agent…** in a tab that is already open. SVG Sketcher asks before it connects. The agent button in the header shows the connection. Click it to see the agent's latest changes or to disconnect.

Chrome guards your computer from sites on the web, so the live demo connects only after you allow it to access other apps and services on this device. If you chose otherwise before, change it in the settings of the site, next to its address. A local copy of the app needs no permission.

### Local copy of the app

Set up the project as described in [Quick Start](../README.md#quick-start), build the server with `npm --prefix mcp ci && npm --prefix mcp run build`, and start SVG Sketcher with `npm run dev`. The server gives links to `http://localhost:5173/` unless `--app` says otherwise.

Agents that read [`.mcp.json`](../.mcp.json) from the folder they are started in find the server by themselves when you start them in the repository.

### Options

Add them to the arguments of the server.

| Option | Purpose |
| --- | --- |
| `--app <url>` | Where SVG Sketcher is served. The default is `http://localhost:5173/`. |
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
- `edit_sketch` draws curves with constraints and dimensions, writes texts, and changes dimensions, parameters, and line types. It can move the label of a dimension, or arrange the dimensions so that they do not cover the drawing or each other. It can write a note around the value of a dimension, such as `2×R8`, and add leaders: notes with an arrow to a curve or a point. It can draw center marks and centerlines, which follow the curves and are exported to SVG and DXF. It can also trim, extend, break, fillet, chamfer, offset, transform, mirror, and repeat curves in a pattern, or remove them. It can put a picture from a file or a link under the drawing, to redraw it or to compare the sketch with it: two places of the picture and their coordinates give its scale and position. It can name curves, points, constraints, and texts, and use these names and yours in later edits. The agent can also try an edit without making it, and get a picture of what would come of it.
- `undo_redo` takes the agent's own changes back, or makes them again.
- `new_sketch` starts an empty sketch.
- `open_file` opens an SVG or DXF file, from a folder or by a link.
- `save_copy` writes an SVG that opens for editing again.
- `export_drawing` writes a plain SVG or a DXF for other programs.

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

The agent has the same tools, except `screenshot`, and it gets no picture of an edit that it tries. It cannot place image files, or draw dimensions in an exported SVG. Only `save_copy` keeps its work: what is in no file is lost when the server stops. The server may read the file you name even if it is not in a `--root` folder. Text uses the fonts that come with SVG Sketcher: Arial, Times New Roman, and Courier New. In an SVG, any other font is replaced by Arial. In a DXF, text in it is left out. The agent is told in both cases.

The build copies the geometry kernel into the server. After `npm run build:kernel`, build the server again. Without a kernel it is built for work with a tab only.

### Build and test

After changing the server, run these from the repository root:

```bash
npm --prefix mcp run build   # types and the server, in mcp/dist/
npm --prefix mcp test        # the tests without a browser need a compiled kernel
```
