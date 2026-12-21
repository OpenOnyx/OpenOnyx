/// <reference types="vite/client" />

interface Window {
  electronAPI: import("./types/desktop").DesktopAPI;
}
