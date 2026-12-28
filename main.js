const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const path = require('path');
const { createStorage } = require('./storage');

const storage = () => createStorage(app.getPath('userData'));

function createWindow() {
  const win = new BrowserWindow({
    width: 980,
    height: 760,
    minWidth: 420,
    minHeight: 500,
    backgroundColor: '#0e1014',
    title: 'Contas do Mês',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // links (ex.: criar token no GitHub) abrem no navegador padrão
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, 'docs', 'index.html'));
}

ipcMain.handle('data:load', () => storage().load());
ipcMain.handle('data:loadV1', () => storage().loadV1());
ipcMain.handle('data:save', (_e, data) => storage().save(data));
ipcMain.handle('data:openFolder', () => shell.openPath(app.getPath('userData')));

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
});

app.on('window-all-closed', () => app.quit());
