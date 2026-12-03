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

Install: download the `.vsix` from [Releases](https://github.com/JohnsonMa-nexplore/ignition/releases), then `code --install-extension ignition-<version>.vsix`.

Updates: on startup Ignition checks for a newer release. Click **Update** on the popup to install it, then **Restart Extensions** to load it.
