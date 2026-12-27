/** Fails when a screen leaves the shared kit or shows a text without a translation. Run: npm run check:ui */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = "client/src";
const problems = [];
const report = (file, line, message) => problems.push(`${file}:${line}  ${message}`);

const files = fs.readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.parentPath.includes("translations"))
  .map((entry) => path.join(entry.parentPath, entry.name).replaceAll("\\", "/"));

const palette = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const rules = [
  [new RegExp(`\\b(?:bg|text|border|ring|from|via|to|fill|stroke|outline|shadow|divide)-(?:${palette})-\\d{2,3}\\b`), "raw palette color: use a token (primary, success, warning, destructive, muted...)"],
  [/\brounded(?:-[trbl]{1,2})?-\[/, "arbitrary radius: use sm, md, lg, xl, 2xl, 3xl or full"],
  [/<button(?![\w-])/, "raw <button>: use Button, IconAction or Choice"],
  [/<select(?![\w-])/, "native <select>: use OptionSelect"],
  [/\bLoader2\b/, "Loader2: use Spinner or LoadingState"],
  [/\bGradientIcon\b/, "GradientIcon: use IconTile"],
  [/type="file"/, "file input: use MediaDropzone"],
  [/type="color"/, "color input: use ColorPicker"],
];
const screens = files.filter((file) => /\/(?:pages|components)\//.test(file) && !file.includes("/components/ui/"));

for (const file of screens) {
  fs.readFileSync(file, "utf8").split("\n").forEach((line, index) => {
    for (const [pattern, message] of rules) if (pattern.test(line)) report(file, index + 1, message);
  });
}

function keys(language) {
  const file = `${root}/lib/translations/${language}.ts`;
  const found = new Set();
  (function walk(node) {
    if (ts.isPropertyAssignment(node) && (ts.isStringLiteral(node.name) || ts.isIdentifier(node.name))) found.add(node.name.text);
    ts.forEachChild(node, walk);
  })(ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest));
  return found;
}
const languages = { pt: keys("pt"), es: keys("es") };

/** The long legal texts are translated while the page is open. Names stay as they are. */
const untranslated = new Set(["Skale Club"]);
for (const file of files.filter((name) => !/\/pages\/(?:terms|privacy)\.tsx$/.test(name))) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const check = (node) => {
    if (ts.isStringLiteralLike(node)) {
      if (!/[A-Za-z]{2}/.test(node.text) || untranslated.has(node.text)) return;
      const missing = Object.keys(languages).filter((language) => !languages[language].has(node.text));
      if (missing.length) report(file, source.getLineAndCharacterOfPosition(node.getStart()).line + 1, `no ${missing.join(" and ")} translation: "${node.text}"`);
    } else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(check);
    else if (ts.isParenthesizedExpression(node)) check(node.expression);
    else if (ts.isBinaryExpression(node) && ["||", "??"].includes(node.operatorToken.getText())) [node.left, node.right].forEach(check);
  };
  (function walk(node) {
    if (ts.isCallExpression(node) && node.expression.getText() === "t" && node.arguments[0]) check(node.arguments[0]);
    ts.forEachChild(node, walk);
  })(source);
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} problem(s) found. The kit rules are in AGENTS.md, under Styling.`);
  process.exit(1);
}
console.log(`UI check passed: ${files.length} files.`);
