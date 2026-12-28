'use strict';
const vscode = require('vscode');
const path = require('path');
const crypto = require('crypto');
const { analyze, toHtml } = require('./index');

let panel = null;
let current = null; // { target, root, line, request }
let model = null;
let running = null;

const config = (k) => vscode.workspace.getConfiguration('codeUml').get(k);
const slash = (p) => p.split(path.sep).join('/');

/** The function whose body holds this line, innermost first. */
function functionAt(m, line) {
  return m.nodes.filter((n) => n.type === 'function' && !n.topLevel && n.file === m.focus && n.line <= line && n.endLine >= line)
    .sort((a, b) => (a.endLine - a.line) - (b.endLine - b.line))[0];
}

function ensurePanel() {
  if (panel) { panel.reveal(undefined, true); return; }
  panel = vscode.window.createWebviewPanel('codeUml', 'Code UML', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] });
  panel.onDidDispose(() => { running?.abort(); panel = current = model = null; });
  panel.webview.onDidReceiveMessage((msg) => (msg.type === 'open' ? openCode(msg) : msg.type === 'save' ? saveImage(msg) : null));
}

async function openCode({ file, line }) {
  if (!model) return;
  const at = new vscode.Position(Math.max(0, line - 1), 0);
  try { await vscode.window.showTextDocument(vscode.Uri.file(path.join(model.root, file)), { viewColumn: vscode.ViewColumn.One, selection: new vscode.Range(at, at) }); } catch (e) { vscode.window.showErrorMessage(`Code UML: ${e.message}`); }
}

async function saveImage({ name, data }) {
  const uri = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(model ? model.root : '', name)) });
  if (!uri) return;
  await vscode.workspace.fs.writeFile(uri, Buffer.from(data, 'base64'));
  vscode.window.setStatusBarMessage(`Saved ${path.basename(uri.fsPath)}`, 4000);
}

async function run(job, quiet = false) {
  running?.abort();
  const control = (running = new AbortController());
  const read = async (progress, token) => {
    token?.onCancellationRequested(() => control.abort());
    const m = await analyze(job.target, { root: job.root, limit: config('maxFiles'), signal: control.signal, onProgress: (d, t) => progress?.report({ message: `${d} of ${t} files` }) });
    if (control.signal.aborted) return;
    m.request = job.request;
    if (job.line) {
      const fn = functionAt(m, job.line);
      if (fn) m.start = fn.id;
      else if (!quiet) vscode.window.showInformationMessage('No function at the cursor, so this shows the whole file.');
    }
    ensurePanel();
    [current, model] = [job, m];
    panel.title = `UML: ${path.basename(m.focus || m.name)}`;
    panel.webview.html = toHtml(m, { nonce: crypto.randomBytes(16).toString('hex') });
  };
  try {
    if (quiet) await read();
    else await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Reading code', cancellable: true }, read);
  } catch (e) {
    if (!control.signal.aborted && !quiet) vscode.window.showErrorMessage(`Code UML: ${e.message}`);
  } finally { if (running === control) running = null; }
}

async function fileJob(uri, line) {
  const target = uri || vscode.window.activeTextEditor?.document.uri;
  if (!target || target.scheme !== 'file') { vscode.window.showInformationMessage('Open a saved source file first.'); return; }
  // Outside a workspace only the file itself is read, not whatever folder it sits in.
  await run({ target: target.fsPath, root: vscode.workspace.getWorkspaceFolder(target)?.uri.fsPath, line, request: crypto.randomUUID() });
}

async function projectJob(uri) {
  let folder = uri;
  if (!folder) {
    const all = vscode.workspace.workspaceFolders || [];
    const active = vscode.window.activeTextEditor && vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri);
    folder = active?.uri || (all.length > 1 ? (await vscode.window.showWorkspaceFolderPick())?.uri : all[0]?.uri);
    if (!folder) { if (!all.length) vscode.window.showInformationMessage('Open a folder first.'); return; }
  }
  await run({ target: folder.fsPath, request: crypto.randomUUID() });
}

function activate(context) {
  let timer;
  context.subscriptions.push(
    vscode.commands.registerCommand('codeUml.file', (uri) => fileJob(uri)),
    vscode.commands.registerCommand('codeUml.function', () => fileJob(undefined, (vscode.window.activeTextEditor?.selection.active.line ?? -1) + 1)),
    vscode.commands.registerCommand('codeUml.project', projectJob),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (!panel || !model || !config('refreshOnSave')) return;
      const rel = slash(path.relative(model.root, doc.uri.fsPath));
      if (!model.files.some((f) => f.path === rel)) return;
      clearTimeout(timer);
      timer = setTimeout(() => current && run(current, true), 400);
    }),
    { dispose: () => { clearTimeout(timer); running?.abort(); } },
  );
  return { state: () => ({ open: !!panel, title: panel?.title, model }) };
}
module.exports = { activate, deactivate() {} };
