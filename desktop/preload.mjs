import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('videoStudioDesktop', {
  isDesktop: true,
  getConfig: () => ipcRenderer.invoke('desktop:get-config'),
  pickOutputFolder: () => ipcRenderer.invoke('desktop:pick-folder'),
  setOutputMode: (mode) => ipcRenderer.invoke('desktop:set-output-mode', mode),
  openFolder: (targetPath) => ipcRenderer.invoke('desktop:open-folder', targetPath),
  saveCookies: (cookiesText) => ipcRenderer.invoke('desktop:save-cookies', cookiesText),
  openCookieLogin: (platform) => ipcRenderer.invoke('desktop:open-cookie-login', platform)
});
