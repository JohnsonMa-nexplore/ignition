const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const CTRL_C = '\x03'
const ID_ENV = 'IGNITION_ID'
const REPO = 'JohnsonMa-nexplore/ignition'

/** command id -> { terminal, running } */
const sessions = new Map()
let treeProvider
let configFile
let extensionUri

function getCommands() {
  try {
    const items = JSON.parse(fs.readFileSync(configFile, 'utf8'))
    return Array.isArray(items) ? items.filter(item => item && item.id && item.label && item.command) : []
  } catch {
    return []
  }
}

function saveCommands(items) {
  fs.mkdirSync(path.dirname(configFile), { recursive: true })
  fs.writeFileSync(configFile, JSON.stringify(items, null, 2) + '\n')
  refresh()
}

function findCommand(idOrItem) {
  const id = typeof idOrItem === 'string' ? idOrItem : idOrItem?.id
  return getCommands().find(item => item.id === id)
}

// Input-box popups, prefilled when editing. Returns undefined if cancelled.
async function promptCommand(existing = {}) {
  const total = 5
  const ask = (step, prompt, value, required) =>
    vscode.window.showInputBox({
      title: `${existing.id ? 'Edit' : 'Add'} command (${step}/${total})`,
      prompt,
      value: value || '',
      ignoreFocusOut: true,
      validateInput: text => (required && !text.trim() ? 'Required' : undefined),
    })

  const label = await ask(1, 'Name', existing.label, true)
  if (label === undefined) return
  const command = await ask(2, 'Command to run', existing.command, true)
  if (command === undefined) return
  const stopCommand = await ask(3, 'Stop command (leave empty for Ctrl+C)', existing.stopCommand, false)
  if (stopCommand === undefined) return
  const cwd = await ask(4, 'Working directory (empty = workspace root; relative paths from workspace root)', existing.cwd, false)
  if (cwd === undefined) return
  const group = await ask(5, 'Group (optional; commands in the same group open as split terminals)', existing.group, false)
  if (group === undefined) return

  return {
    id: existing.id || crypto.randomUUID(),
    label: label.trim(),
    command: command.trim(),
    ...(stopCommand.trim() && { stopCommand: stopCommand.trim() }),
    ...(cwd.trim() && { cwd: cwd.trim() }),
    ...(group.trim() && { group: group.trim() }),
  }
}

async function addCommand() {
  const def = await promptCommand()
  if (def) saveCommands([...getCommands(), def])
}

async function editCommand(def) {
  const updated = await promptCommand(def)
  if (!updated) return
  saveCommands(getCommands().map(item => (item.id === def.id ? updated : item)))
}

async function deleteCommand(def) {
  const answer = await vscode.window.showWarningMessage(`Delete "${def.label}"?`, { modal: true }, 'Delete')
  if (answer !== 'Delete') return
  saveCommands(getCommands().filter(item => item.id !== def.id))
  sessions.delete(def.id)
}

function resolveCwd(cwd) {
  if (!cwd) return undefined
  if (path.isAbsolute(cwd)) return cwd
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
  return root ? path.join(root, cwd) : cwd
}

function isRunning(id) {
  return sessions.get(id)?.running === true
}

// An open terminal of another command in the same group, to split beside.
function findGroupTerminal(def) {
  if (!def.group) return
  const groupIds = getCommands()
    .filter(item => item.group === def.group && item.id !== def.id)
    .map(item => item.id)
  for (const id of groupIds) {
    const terminal = sessions.get(id)?.terminal
    if (isOpen(terminal)) return terminal
  }
}

// Terminals we disposed; they still report no exitStatus until VS Code finishes closing them.
const closing = new WeakSet()

function isOpen(terminal) {
  return terminal !== undefined && terminal.exitStatus === undefined && !closing.has(terminal)
}

// Disposes the terminal and resolves once VS Code reports it closed.
function closeTerminal(terminal) {
  closing.add(terminal)
  return new Promise(resolve => {
    const timer = setTimeout(done, 3000)
    const sub = vscode.window.onDidCloseTerminal(closed => {
      if (closed === terminal) done()
    })
    function done() {
      clearTimeout(timer)
      sub.dispose()
      resolve()
    }
    terminal.dispose()
  })
}

// Terminal IDs can't be set, so terminals carry an env tag; name is the fallback for restored ones.
function findOpenTerminal(tag, name) {
  const open = vscode.window.terminals.filter(isOpen)
  return open.find(terminal => terminal.creationOptions?.env?.[ID_ENV] === tag) || open.find(terminal => terminal.name === name)
}

// Re-link terminals that outlived a window reload; assume they are still running.
function adoptTerminals() {
  for (const def of getCommands()) {
    if (isOpen(sessions.get(def.id)?.terminal)) continue
    const terminal = findOpenTerminal(def.id, def.label)
    if (terminal) sessions.set(def.id, { terminal, running: true })
  }
  refresh()
}

function getGroupCommands(group) {
  return getCommands().filter(def => def.group === group)
}

function runAll(defs) {
  defs.filter(def => !isRunning(def.id)).forEach(run)
}

function stopAll(defs) {
  return Promise.all(defs.filter(def => isRunning(def.id)).map(stop))
}

function getTerminal(def) {
  const session = sessions.get(def.id)
  if (isOpen(session?.terminal)) return session.terminal
  const existing = findOpenTerminal(def.id, def.label)
  if (existing) {
    sessions.set(def.id, { terminal: existing, running: false })
    return existing
  }
  const parentTerminal = findGroupTerminal(def)
  const terminal = vscode.window.createTerminal({
    name: def.label,
    cwd: resolveCwd(def.cwd),
    env: { [ID_ENV]: def.id },
    ...(parentTerminal && { location: { parentTerminal } }),
  })
  sessions.set(def.id, { terminal, running: false })
  return terminal
}

function setRunning(id, running) {
  const session = sessions.get(id)
  if (session) session.running = running
  refresh()
}

function run(def) {
  const terminal = getTerminal(def)
  terminal.show(true)
  terminal.sendText(def.command, true)
  setRunning(def.id, true)
}

// Resolves with the exit code when the shell reports the command finished; undefined on timeout or without shell integration.
function waitForEnd(terminal, timeoutMs) {
  return new Promise(resolve => {
    if (!vscode.window.onDidEndTerminalShellExecution) return setTimeout(resolve, 1000)
    const timer = setTimeout(() => done(undefined), timeoutMs)
    const sub = vscode.window.onDidEndTerminalShellExecution(event => {
      if (event.terminal === terminal) done(event.exitCode)
    })
    function done(exitCode) {
      clearTimeout(timer)
      sub.dispose()
      resolve(exitCode)
    }
  })
}

// Stops the command, then closes its terminal.
async function stop(def) {
  const terminal = sessions.get(def.id)?.terminal
  setRunning(def.id, false)
  if (!def.stopCommand) {
    if (!isOpen(terminal)) return
    const ended = waitForEnd(terminal, 5000)
    terminal.sendText(CTRL_C, false)
    await ended
    sessions.delete(def.id)
    await closeTerminal(terminal)
    return
  }
  const stopTag = `${def.id}:stop`
  const stopName = `${def.label} · stop`
  const stopTerminal =
    findOpenTerminal(stopTag, stopName) ||
    vscode.window.createTerminal({ name: stopName, cwd: resolveCwd(def.cwd), env: { [ID_ENV]: stopTag } })
  const ended = waitForEnd(stopTerminal, 30000)
  stopTerminal.sendText(def.stopCommand, true)
  const exitCode = await ended
  sessions.delete(def.id)
  // Keep the stop terminal open when the stop command failed, so its output can be read.
  const failed = exitCode !== 0 && exitCode !== undefined
  if (failed) stopTerminal.show()
  await Promise.all([isOpen(terminal) && closeTerminal(terminal), !failed && closeTerminal(stopTerminal)])
}

async function restart(def) {
  if (isRunning(def.id)) await stop(def)
  run(def)
}

function show(def) {
  const session = sessions.get(def.id)
  if (isOpen(session?.terminal)) session.terminal.show()
  else vscode.window.showInformationMessage(`${def.label} has no open terminal.`)
}

class CommandTreeProvider {
  constructor() {
    this.emitter = new vscode.EventEmitter()
    this.onDidChangeTreeData = this.emitter.event
  }

  refresh() {
    this.emitter.fire()
  }

  // Top level: ungrouped commands and one node per group, in list order.
  getChildren(element) {
    const commands = getCommands()
    if (element?.group) return commands.filter(def => def.group === element.group)
    const seen = new Set()
    const children = []
    for (const def of commands) {
      if (!def.group) children.push(def)
      else if (!seen.has(def.group)) {
        seen.add(def.group)
        children.push({ type: 'group', group: def.group })
      }
    }
    return children
  }

  getTreeItem(element) {
    return element.type === 'group' ? this.getGroupItem(element) : this.getCommandItem(element)
  }

  getGroupItem({ group }) {
    const members = getGroupCommands(group)
    const runningCount = members.filter(def => isRunning(def.id)).length
    const item = new vscode.TreeItem(group, vscode.TreeItemCollapsibleState.Expanded)
    item.id = `group:${group}`
    item.description = `${runningCount}/${members.length}`
    item.contextValue = 'group'
    item.iconPath = new vscode.ThemeIcon('layers', runningCount ? new vscode.ThemeColor('charts.orange') : undefined)
    return item
  }

  getCommandItem(def) {
    const running = isRunning(def.id)
    const item = new vscode.TreeItem(def.label)
    item.id = def.id
    item.description = def.command
    item.tooltip = `${def.command}\nStop: ${def.stopCommand || 'Ctrl+C'}${def.cwd ? `\ncwd: ${def.cwd}` : ''}${def.group ? `\nGroup: ${def.group}` : ''}`
    item.contextValue = running ? 'running' : 'idle'
    item.iconPath = vscode.Uri.joinPath(extensionUri, 'media', running ? 'stove-on.svg' : 'stove-off.svg')
    item.command = running
      ? { command: 'ignition.show', title: 'Show Terminal', arguments: [def] }
      : { command: 'ignition.run', title: 'Run', arguments: [def] }
    return item
  }
}

function refresh() {
  treeProvider?.refresh()
}

function withDef(fn) {
  return arg => {
    const def = findCommand(arg)
    if (!def) return vscode.window.showWarningMessage('Ignition: command not found.')
    return fn(def)
  }
}

const uriActions = new Map([
  ['start', runAll],
  ['stop', stopAll],
  ['restart', defs => Promise.all(defs.map(restart))],
])

// vscode://johnsonma.ignition/<action>?<target>[&folder=<path>]
// Any web page can open these links: they may only pick saved commands, never supply shell text.
function handleUri(uri) {
  // Notifications render [text](command:...) as a clickable link, so break that up in text from the URL.
  const fail = message => vscode.window.showErrorMessage(`Ignition: ${message}`.replaceAll('](', '] ('))

  const name = uri.path.slice(1)
  const action = uriActions.get(name)
  if (!action) return fail(`unknown action "${name}". Use start, stop or restart.`)

  // VS Code has already decoded the query. Split only before known names, so values may contain "&", "+" or "%".
  const params = uri.query.split(/&(?=(?:group|label|all|folder)=)/).map(part => {
    const [key, ...value] = part.split('=')
    return [key, value.join('=')]
  })
  const targets = params.filter(([key]) => key !== 'folder')
  const [key, value] = targets[0] || []
  if (targets.length !== 1 || !value || !['group', 'label', 'all'].includes(key) || (key === 'all' && value !== 'true')) {
    return fail('the link needs exactly one of group=<name>, label=<label> or all=true.')
  }

  // VS Code delivers the link to one window, which may have another folder open.
  for (const [, folder] of params.filter(([key]) => key === 'folder')) {
    const { fsPath } = vscode.Uri.file(path.resolve(folder))
    if (!vscode.workspace.workspaceFolders?.some(item => item.uri.fsPath === fsPath)) {
      return fail(`folder "${folder}" is not open in this window. Nothing was run.`)
    }
  }

  const defs = key === 'group' ? getGroupCommands(value) : getCommands().filter(def => key === 'all' || def.label === value)
  if (!defs.length) return fail(key === 'all' ? 'no saved commands in this window.' : `no ${key} named "${value}" in this window.`)
  return action(defs)
}

// "1.10.0" is newer than "1.9.2".
function isNewer(latest, current) {
  const a = latest.split('.').map(Number)
  const b = current.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0)
  }
  return false
}

// Offers the latest GitHub release when it is newer; one click installs it.
async function checkForUpdate(context) {
  let release
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`)
    if (!response.ok) return
    release = await response.json()
  } catch {
    return // offline or rate limited; try again next start
  }
  const latest = release.tag_name.replace(/^v/, '')
  const current = context.extension.packageJSON.version
  const asset = release.assets.find(item => item.name.endsWith('.vsix'))
  if (!asset || !isNewer(latest, current)) return

  const answer = await vscode.window.showInformationMessage(`Ignition ${latest} is available (you have ${current}).`, 'Update')
  if (answer !== 'Update') return
  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Updating Ignition to ${latest}…` },
      async () => {
        const download = await fetch(asset.browser_download_url)
        if (!download.ok) throw new Error(`Download failed (${download.status})`)
        const file = path.join(context.globalStorageUri.fsPath, asset.name)
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, Buffer.from(await download.arrayBuffer()))
        await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file))
      },
    )
  } catch (error) {
    return vscode.window.showErrorMessage(`Ignition update failed: ${error.message}`)
  }
  // Restarting only the extension host keeps editors and terminals open.
  const restart = await vscode.window.showInformationMessage(`Ignition ${latest} installed.`, 'Restart Extensions')
  if (restart) await vscode.commands.executeCommand('workbench.action.restartExtensionHost')
}

function activate(context) {
  extensionUri = context.extensionUri
  // Per workspace; global storage only when no folder is open.
  const storageUri = context.storageUri || context.globalStorageUri
  configFile = path.join(storageUri.fsPath, 'commands.json')
  treeProvider = new CommandTreeProvider()

  // Pick up hand edits to the config file.
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(storageUri, 'commands.json'),
  )
  watcher.onDidChange(refresh)
  watcher.onDidCreate(refresh)
  watcher.onDidDelete(refresh)
  context.subscriptions.push(watcher)

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('ignition.list', treeProvider),
    vscode.window.registerUriHandler({ handleUri }),
    vscode.commands.registerCommand('ignition.run', withDef(run)),
    vscode.commands.registerCommand('ignition.stop', withDef(stop)),
    vscode.commands.registerCommand('ignition.restart', withDef(restart)),
    vscode.commands.registerCommand('ignition.show', withDef(show)),
    vscode.commands.registerCommand('ignition.pick', async () => {
      const picked = await vscode.window.showQuickPick(
        getCommands().map(def => ({
          label: `${isRunning(def.id) ? '$(debug-stop)' : '$(play)'} ${def.label}`,
          description: def.command,
          def,
        })),
        { placeHolder: 'Run or stop a command' },
      )
      if (picked) return isRunning(picked.def.id) ? stop(picked.def) : run(picked.def)
    }),
    vscode.commands.registerCommand('ignition.runAll', () => runAll(getCommands())),
    vscode.commands.registerCommand('ignition.stopAll', () => stopAll(getCommands())),
    vscode.commands.registerCommand('ignition.stopGroup', node => node?.group && stopAll(getGroupCommands(node.group))),
    vscode.commands.registerCommand('ignition.runGroup', node => node?.group && runAll(getGroupCommands(node.group))),
    vscode.commands.registerCommand('ignition.add', addCommand),
    vscode.commands.registerCommand('ignition.edit', withDef(editCommand)),
    vscode.commands.registerCommand('ignition.delete', withDef(deleteCommand)),
    vscode.commands.registerCommand('ignition.openFile', async () => {
      if (!fs.existsSync(configFile)) saveCommands([])
      await vscode.window.showTextDocument(vscode.Uri.file(configFile))
    }),
    // Restored terminals can appear after activation.
    vscode.window.onDidOpenTerminal(adoptTerminals),
    vscode.window.onDidCloseTerminal(terminal => {
      for (const [id, session] of sessions) {
        if (session.terminal === terminal) sessions.delete(id)
      }
      refresh()
    }),
  )

  // With shell integration, flip back to idle when the command exits on its own.
  if (vscode.window.onDidEndTerminalShellExecution) {
    context.subscriptions.push(
      vscode.window.onDidEndTerminalShellExecution(event => {
        for (const [id, session] of sessions) {
          if (session.terminal === event.terminal && session.running) setRunning(id, false)
        }
      }),
    )
  }

  adoptTerminals()
  checkForUpdate(context)
}

function deactivate() {}

module.exports = { activate, deactivate }
