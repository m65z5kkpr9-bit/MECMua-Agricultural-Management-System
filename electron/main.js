const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

const webRoot = path.resolve(__dirname, '..', 'www');
const startPage = path.join(webRoot, 'index.html');
let mainWindow = null;

function openExternalUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch (error) {
    console.error('Rejected invalid external URL:', error);
    return;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'mailto:') {
    console.warn('Rejected unsupported external URL protocol:', url.protocol);
    return;
  }

  shell.openExternal(url.href).catch(error => {
    console.error('Could not open external URL:', error);
  });
}

function isAppFileUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'file:') return false;
    const filePath = path.resolve(fileURLToPath(url));
    const relativePath = path.relative(webRoot, filePath);
    return relativePath === '' ||
      (!relativePath.startsWith(`..${path.sep}`) && relativePath !== '..' && !path.isAbsolute(relativePath));
  } catch {
    return false;
  }
}

function createWindow() {
  if (mainWindow) {
    mainWindow.focus();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#2b1e16',
    title: 'MECMua',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternalUrl(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAppFileUrl(url)) return;
    event.preventDefault();
    openExternalUrl(url);
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.loadFile(startPage).catch(error => {
    console.error('Could not load the MECMua desktop app:', error);
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', createWindow);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
