# Ignition

Sidebar buttons that run shell commands in a VS Code terminal.

- **+** in the panel title adds a command through popups: name, command, stop command, working directory, group.
- **✎** on a row edits it the same way (prefilled). Right-click → Delete.
- **Run** (▶) opens or reuses a terminal named after the command and runs it. Commands with the same **group** open as split panes of one terminal.
- **Stop** (■) runs the stop command in a separate terminal, or sends Ctrl+C if none is set, then closes the terminal. A failed stop command leaves its terminal open.
- **Start All** (⏵⏵) in the panel title runs every command that is not already running.
- Grouped commands sit under a group row; its ⏵⏵ starts the whole group and ■ stops it. **Stop All** sits next to Start All.
- **Restart**, **Show terminal**, and `Ignition: Run…` in the command palette.

Config is per workspace: `commands.json` in VS Code's workspace storage for that folder (global storage when no folder is open). The `{}` button in the panel title opens it; hand edits are picked up.

## Links

Start and stop saved commands from a terminal, script or coding agent:

```sh
open "vscode://johnsonma.ignition/start?group=dev"
open "vscode://johnsonma.ignition/restart?label=My%20Server"
open "vscode://johnsonma.ignition/stop?all=true&folder=/Users/me/my-app"
```

Format: `vscode://johnsonma.ignition/<action>?<target>[&folder=<path>]` (`open` is macOS; use `xdg-open` on Linux).

- **Action**: `start` (skips commands already running), `stop` or `restart` (also starts commands that are not running).
- **Target**: exactly one of `group=<name>`, `label=<label>` or `all=true`. Names must match exactly.
- **Folder** (optional, recommended): absolute path of the folder open in VS Code. VS Code delivers a link to only one window; if that window does not have this folder open, nothing runs and an error names the folder.
- URL-encode names and paths: `My Server` → `My%20Server`, `A & B` → `A%20%26%20B`. Use `%20` for a space, not `+`.

Links only run commands already saved in `commands.json`. VS Code asks before opening one; any web page can open these links, so think twice before ticking "Do not ask me again".

## Install

Download the `.vsix` from [Releases](https://github.com/JohnsonMa-nexplore/ignition/releases), then `code --install-extension ignition-<version>.vsix`.

Updates: on startup Ignition checks for a newer release. Click **Update** on the popup to install it, then **Restart Extensions** to load it.
