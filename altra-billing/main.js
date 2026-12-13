const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
if (!app.requestSingleInstanceLock()) app.quit();
let mainWindow = null;
function createWindow() {
  mainWindow = new BrowserWindow({ width: 1366, height: 860, minWidth: 1024, minHeight: 680, title: 'ALTRA-BILLING', autoHideMenuBar: true, backgroundColor: '#F8FAFC', webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: false } });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('http://') || url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  mainWindow.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); if (url.startsWith('http://') || url.startsWith('https://')) shell.openExternal(url); } });
  mainWindow.on('closed', () => { mainWindow = null; });
}
app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });
app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
