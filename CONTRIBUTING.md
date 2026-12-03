# Contributing

Build locally: `npx @vscode/vsce package && code --install-extension ignition-<version>.vsix --force`

Release: bump `version` in `package.json`, then push a matching `v*` tag (e.g. `git tag v0.0.3 && git push --tags`). The Release action packages the `.vsix` with that version and attaches it to a GitHub release. Installed copies offer the update on their next start.
