// Format only Git-visible source, never dependency trees, private data, or generated builds.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

const root = fileURLToPath(new URL('..', import.meta.url));
const write = process.argv.includes('--write');
const webOnly = process.argv.includes('--web-only');
const extensions = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.css',
  '.html',
  '.yml',
  '.yaml',
  '.sh',
  '.svg',
  '.plist',
  '.xml',
  '.md',
]);
const files = [
  ...new Set(
    execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
    })
      .split('\0')
      .filter(Boolean),
  ),
].sort();
let failed = false,
  formatted = 0;
for (const file of files) {
  if (!extensions.has(path.extname(file)) && file !== '.swift-format') continue;
  const absolute = path.join(root, file);
  const info = await prettier.getFileInfo(absolute, {
    ignorePath: path.join(root, '.prettierignore'),
    resolveConfig: false,
  });
  if (info.ignored) continue;
  const options = { ...(await prettier.resolveConfig(absolute)), filepath: absolute };
  if (file === '.swift-format') options.parser = 'json';
  const source = readFileSync(absolute, 'utf8');
  if (write) {
    const result = await prettier.format(source, options);
    if (result !== source) {
      writeFileSync(absolute, result);
      formatted++;
    }
  } else if (!(await prettier.check(source, options))) {
    console.error('Needs formatting: ' + file);
    failed = true;
  }
}

// Native/Python formatters remain development tools, not application dependencies.
function run(command, args) {
  try {
    execFileSync(command, args, { cwd: root, stdio: 'inherit' });
  } catch (error) {
    console.error(`Formatter failed: ${command}. See README development setup.`);
    failed = true;
  }
}
if (!webOnly) {
  const swift = files.filter((file) => file.endsWith('.swift'));
  if (swift.length)
    run('xcrun', [
      'swift-format',
      write ? 'format' : 'lint',
      ...(write ? ['--in-place'] : ['--strict']),
      '--configuration',
      path.join(root, '.swift-format'),
      ...swift,
    ]);
  const python = files.filter((file) => file.endsWith('.py'));
  const localPython = path.join(
    root,
    '.venv-format',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
  );
  if (python.length)
    run(
      process.env.PELOTONIC_FORMAT_PYTHON || (existsSync(localPython) ? localPython : 'python3'),
      ['-m', 'black', ...(write ? [] : ['--check']), ...python],
    );
}
console.log(
  write
    ? `Formatted ${formatted} web/configuration files; native/Python tools reported above.`
    : 'Formatting check ' + (failed ? 'failed.' : 'passed.'),
);
process.exitCode = failed ? 1 : 0;
