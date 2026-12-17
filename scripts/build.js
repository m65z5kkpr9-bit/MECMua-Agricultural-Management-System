const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const webOutput = path.join(projectRoot, 'www');
const excludedDirectories = new Set([
  '.git',
  'ios',
  'node_modules',
  'supabase',
  'www',
]);
const webExtensions = new Set([
  '.css',
  '.gif',
  '.html',
  '.ico',
  '.jpeg',
  '.jpg',
  '.js',
  '.json',
  '.map',
  '.png',
  '.svg',
  '.webmanifest',
  '.webp',
  '.woff',
  '.woff2',
]);
const excludedFiles = new Set([
  'capacitor.config.json',
  'package-lock.json',
  'package.json',
]);

function copyWebFiles(sourceDirectory, destinationDirectory) {
  for (const entry of fs.readdirSync(sourceDirectory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (
        excludedDirectories.has(entry.name) ||
        (sourceDirectory === projectRoot && entry.name === 'scripts')
      ) {
        continue;
      }

      const sourcePath = path.join(sourceDirectory, entry.name);
      const destinationPath = path.join(destinationDirectory, entry.name);
      fs.mkdirSync(destinationPath, { recursive: true });
      copyWebFiles(sourcePath, destinationPath);
      continue;
    }

    if (
      excludedFiles.has(entry.name) ||
      !webExtensions.has(path.extname(entry.name).toLowerCase())
    ) {
      continue;
    }

    fs.copyFileSync(
      path.join(sourceDirectory, entry.name),
      path.join(destinationDirectory, entry.name),
    );
  }
}

fs.rmSync(webOutput, { recursive: true, force: true });
fs.mkdirSync(webOutput, { recursive: true });
copyWebFiles(projectRoot, webOutput);
console.log('Web files copied to www/.');
