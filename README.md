# Colorify for Orca

One color per **project**. Every worktree of a project paints Orca's window with the same color, so
a color always means the same project. Inspired by [Tint](https://github.com/anindosarker/Tint),
which gives each workspace its own color.

## Install

Needs Orca 1.4.291 or newer.

```sh
orca plugin install agch-dev/colorify
```

Orca lists the access the plugin asks for and waits for your approval: read your projects and
workspaces, run Orca's command that opens the sidebar, keep its own storage, and set the window
colors. To get a newer version later, run `orca plugin update agch-dev.colorify`.

## How it works

- The first time you open a workspace of a project, the project gets the palette color that looks
  least like the ones already in use. It keeps that color, also in worktrees you create later.
- A worktree created on a folder of Orca's sidebar covers several projects, so it gets a color of
  its own. The projects in the folder keep theirs.
- There are 16 palette colors. After that, the least used ones repeat.
- The status bar shows the name of the project or folder worktree. Click it to open the right sidebar, where the
  **Project colors** panel lists all of them and lets you change its color.

| Command | Does |
| --- | --- |
| `Colorify: Give this project or folder worktree another color` | picks a different palette color |
| `Colorify: Remove the color of this project or folder worktree` | shows the plain theme for it from now on |
| `Colorify: Toggle light and dark` | switches between light and dark |
| `Colorify: Show project colors` | opens or closes the right sidebar |

## Good to know

- Colorify replaces your app, editor and terminal theme with Orca's default one plus the project
  color. To go back, disable it and pick your theme again in Settings.
- It starts in dark mode. Switch modes with Colorify's command or panel, not in Orca's settings:
  the next color change would put Colorify's mode back.
- Do not run it together with Tint: both set the window colors.

## Develop

```sh
orca plugin dev load .     # prints the access it needs and the --approve command
orca plugin types .
orca plugin validate .
orca plugin test .
npx tsc -p .
```

## License

MIT, see [LICENSE](LICENSE). Parts adapted from Tint are listed in
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
