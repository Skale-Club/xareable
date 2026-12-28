import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkspace, parseTokens, patchTokens, revision } from './workspace.mjs';
import { tokenFile } from './catalog.mjs';

const css = '\uFEFF/* Keep this. */\r\n@layer base {\r\n' +
  '  :root { --brand: /* lead */ 224 86% 60% /* trail */; --paper: #123a; --radius: 12px; --alias: var(--brand); }\r\n' +
  '  .dark { --brand: 250 28% 40%; }\r\n}\r\n' +
  '.dark { --brand: /* dark lead */ 240 30% 50% /* dark trail */; --dark-only: #ddd; }\r\n' +
  ':root { --shadow: rgba(12, 34, 56, .3); --glow: oklch(70% .2 30); }\r\n' +
  '@media (min-width: 400px) { :root { --paper: #fff; } .dark { --brand: 0 0% 0%; } }\r\n';
const client = 'client/src/';
const components = client + 'components/';
const pages = client + 'pages/';
const buttonFile = components + 'ui/button.tsx';
const styleTokens = 'tailwind.config.ts';

function fixture(t) {
  const testRoot = fs.realpathSync.native(fileURLToPath(new URL('../', import.meta.url)));
  const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(testRoot, '.xareable-workspace-test-')));
  const project = path.join(temp, 'project');
  const backups = path.join(temp, 'backups');
  const write = (file, content) => {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    return target;
  };
  const remove = (dir) => {
    assert.equal(path.dirname(dir), testRoot);
    assert.match(path.basename(dir), /^\.xareable-workspace-test-/);
    fs.rmSync(dir, { recursive: true, force: true });
  };
  t.after(() => remove(temp));
  write(tokenFile, css);
  write(pages + 'posts.tsx', 'export default function PostsPage() { return <main>Posts</main> }\n');
  write(pages + 'my/details/PieceDetails.tsx', 'export default function PieceDetails() { return <main>Details</main> }\n');
  write(buttonFile, '\uFEFFimport { cn } from "@/lib/utils";\r\n' +
    'const Button = () => <button className={cn("primary")}>Original</button>;\r\n' +
    'const LABEL = "Label"; const settings = { width: 12 };\r\n' +
    'export { Button, LABEL, settings as Settings };\r\n');
  write(components + 'ui/badge.tsx', 'export { Example as Badge } from "./nested/badges";');
  write(components + 'ui/form-field.tsx', 'import ExampleView from "./nested/badges"; ' +
    'export { ExampleView as SettingRow }; export function FormField() { return <fieldset/>; }');
  write(components + 'ui/nested/badges.tsx', 'export function Example() { return <div/> }\n' +
    'export default function PrimaryBadge() { return <span/> }\n' +
    'export const PlainNumber = 12;\n' +
    'export const Wrapped = React.forwardRef((props, ref) => <div ref={ref} {...props}/>);');
  write(components + 'ui/Dialog.tsx', 'import * as Primitive from "@radix-ui/react-dialog"; const Dialog = Primitive.Root; export { Dialog };');
  write(components + 'ui/nested/styles.css', '.badge {color: red;}');
  write(styleTokens, 'export const PAGE_BASE = "#0b0b0b";\n');
  write(client + 'lib/utils.ts', 'export { cn } from "@shared/class-names.js";\n');
  write('shared/class-names.ts', 'import { tokenize } from "./tokenize.js";\nexport const cn = (s: string) => tokenize(s);\n');
  write('shared/tokenize.ts', 'export const tokenize = (s: string) => s;\n');
  return { temp, project, backups, write, workspace: createWorkspace(project, backups) };
}

test('edits active dark colours and root fallbacks while preserving other selectors, BOM, comments and CRLF', () => {
  assert.deepEqual(parseTokens(css), [
    { name: '--brand', value: '240 30% 50%', scope: '.dark' },
    { name: '--paper', value: '#123a', scope: ':root' },
    { name: '--shadow', value: 'rgba(12, 34, 56, .3)', scope: ':root' },
    { name: '--glow', value: 'oklch(70% .2 30)', scope: ':root' },
    { name: '--dark-only', value: '#ddd', scope: '.dark' },
  ]);
  const updated = patchTokens(css, {
    '--brand': '220 80% 50%',
    '--paper': 'hsl(36deg 20% 70%)',
    '--glow': 'rgb(20 30 40 / 80%)',
  });
  assert.equal(updated, css.replace('240 30% 50%', '220 80% 50%')
    .replace('#123a', 'hsl(36deg 20% 70%)').replace('oklch(70% .2 30)', 'rgb(20 30 40 / 80%)'));
});

test('rejects non-colour tokens, malformed colours, injections and incompatible channel changes', () => {
  for (const changes of [null, [], {}, { '--alias': '#abcdef' }, { '--missing': '#abcdef' },
    { '--paper': false }, { '--paper': '#12345' }, { '--paper': 'rgb(255)' }, { '--paper': 'oklch(test)' },
    { '--paper': 'url(/asset)' }, { '--paper': '#123; color:red' }, { '--paper': '#123 !important' },
    { '--paper': '224 86% 60%' }, { '--brand': '#abcdef' }]) {
    assert.throws(() => patchTokens(css, changes), { status: 400 });
  }
});

test('discovers recursive screens, CSS, design tokens and actual component exports', (t) => {
  const { workspace } = fixture(t);
  const catalog = workspace.catalog();
  assert.equal(catalog.name, 'Xareable');
  assert.equal(catalog.tokenFile, tokenFile);
  assert(catalog.files.includes(components + 'ui/nested/styles.css'));
  assert(catalog.files.includes(styleTokens));
  assert.deepEqual(catalog.screens.slice(0, 3).map(({ id, scenario, fixture }) => [id, scenario, fixture]), [
    ['posts', 'posts', true],
    ['posts-empty', 'posts-empty', true],
    ['posts-loading', 'posts-loading', true],
  ]);
  assert(catalog.screens.some((item) => item.name === 'Piece Details' && item.group === 'My / Details' && !item.fixture && item.editable));
  assert.deepEqual(catalog.components.map(({ name, fixture }) => [name, fixture]), [
    ['Badge', true],
    ['Button', true],
    ['FormField', true],
    ['SettingRow', true],
    ['Dialog', false],
    ['Example', false],
    ['PrimaryBadge', false],
    ['Wrapped', false],
  ]);
});

test('never exposes API, dedicated server modules, backups or alternate path spellings', (t) => {
  const { workspace, write } = fixture(t);
  for (const [file, contents] of [
    ['.env.local', 'SECRET=example'],
    [pages + 'api/data.tsx', 'export default () => <main/>;'],
    [pages + 'admin/api.tsx', 'export default () => <main/>;'],
    [components + 'api/panel.tsx', 'export default () => <article/>;'],
    [components + 'server/panel.tsx', 'export default () => <article/>;'],
    [components + 'panel.server.tsx', 'export default () => <article/>;'],
    [components + 'panel.secrets.tsx', 'export default () => <article/>;'],
    [components + 'owner-only.tsx', 'import "server-only"; export default () => <article/>;'],
    [components + 'actions.tsx', '"use server"; export default () => <article/>;'],
    [components + 'backend.tsx', 'export { UserPanel } from "../../../server/UserPanel";'],
    ['server/Root.tsx', 'export default () => <article/>;'],
  ]) {
    write(file, contents);
    assert(!workspace.files().includes(file));
    assert.throws(() => workspace.read(file), { status: 403 });
  }
  for (const file of [
    '../.env.local', client + '../src/index.css', client + '/index.css', 'client\\src\\index.css',
    client + 'INDEX.css', components + 'UI/button.tsx', buttonFile + ':stream',
    buttonFile + '.', components + 'CON/card.tsx', null, 'C:/Windows/file.css',
  ]) {
    assert.throws(() => workspace.read(file), { status: 403 });
  }
});

test('excludes hard links and a junction under an apparently eligible parent', (t) => {
  const { workspace, temp, project } = fixture(t);
  const outside = path.join(temp, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'linked.tsx'), 'export function Linked() { return <main/> }');
  fs.symlinkSync(outside, path.join(project, components, 'linked'), 'junction');
  fs.linkSync(path.join(outside, 'linked.tsx'), path.join(project, components, 'hard-linked.tsx'));
  assert.throws(() => workspace.read(components + 'linked/linked.tsx'), { status: 403 });
  assert.throws(() => workspace.read(components + 'hard-linked.tsx'), { status: 403 });
  assert(!workspace.files().some((file) => file.includes('linked')));
  const source = workspace.read(buttonFile);
  const backupLink = path.join(temp, 'backup-link');
  fs.symlinkSync(outside, backupLink, 'junction');
  const linkedBackupWorkspace = createWorkspace(project, path.join(backupLink, 'nested'));
  assert.throws(() => linkedBackupWorkspace.save(source.file, source.revision, () => 'export const Button = () => <button/>;'), { status: 403 });
  assert(!fs.existsSync(path.join(outside, 'nested')));
  assert.equal(workspace.read(source.file).content, source.content);
});

test('catalog revision follows transitive preview dependencies and ignores unrelated source', (t) => {
  const { workspace, write } = fixture(t);
  const old = workspace.catalog().revision;
  write(client + 'lib/unrelated.ts', 'export const unrelated = 1');
  assert.equal(workspace.catalog().revision, old);
  write('shared/tokenize.ts', 'export const tokenize = (s: string) => s.trim();\n');
  const changed = workspace.catalog().revision;
  assert.notEqual(changed, old);
  write('ui-explorer/preview.tsx', 'export default function Preview() { return <div/>; }');
  assert.notEqual(workspace.catalog().revision, changed);
});

test('save stores the exact previous bytes and restores by revision', (t) => {
  const { workspace, backups, project } = fixture(t);
  const source = workspace.read(buttonFile);
  const original = fs.readFileSync(path.join(project, source.file));
  const next = workspace.save(source.file, source.revision, (content) => content.replace('Original', 'New'));
  assert.notEqual(next.revision, source.revision);
  assert.equal(next.revision, revision(next.content));
  assert.deepEqual(fs.readFileSync(path.join(backups, source.revision + '.txt')), original);
  assert.deepEqual(fs.readFileSync(path.resolve(project, next.backup)), original);
  assert.equal(workspace.save(source.file, next.revision, () => source.content).revision, source.revision);
  assert.deepEqual(fs.readFileSync(path.join(project, source.file)), original);
});

test('stale source and token revisions leave concurrent edits intact', (t) => {
  const { workspace, write } = fixture(t);
  const source = workspace.read(tokenFile);
  const outsideEdit = css + '/* Another session. */\r\n';
  write(source.file, outsideEdit);
  assert.throws(() => workspace.save(source.file, source.revision, (content) => patchTokens(content, { '--paper': '#123456' })), { status: 409 });
  const current = workspace.read(source.file);
  assert.throws(() => workspace.save(current.file, current.revision, (content) => {
    write(current.file, outsideEdit + '/* Concurrent edit. */\r\n');
    return content.replace('#123a', '#012345');
  }), { status: 409 });
  assert.match(workspace.read(source.file).content, /\/\* Concurrent edit\. \*\//);
});

test('checks CSS, TypeScript and TSX syntax and rejects invalid source before backing it up', (t) => {
  const { workspace, backups } = fixture(t);
  for (const [file, value, status] of [
    [buttonFile, 'export function Broken( {', 422],
    [styleTokens, 'export const FIELD = {', 422],
    [tokenFile, ':root{color:red', 422],
    [tokenFile, 'a\0b', 400],
    [tokenFile, '\uD800', 400],
    [tokenFile, 'x'.repeat(1024 * 1024 + 1), 400],
    [buttonFile, 'import "server-only";\nexport const Button = () => <button/>;', 403],
  ]) {
    const old = workspace.read(file);
    assert.throws(() => workspace.save(file, old.revision, () => value), { status });
    assert.deepEqual(workspace.read(file), old);
  }
  assert(!fs.existsSync(backups));
});
