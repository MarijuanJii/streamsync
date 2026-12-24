/**
 * Minimal stand-in for Electron's main-process types during standalone
 * `tsc --noEmit` checks. Pear Desktop supplies the real `electron` module.
 */

export interface MenuItemConstructorOptions {
  label?: string;
  type?: "normal" | "separator" | "submenu" | "checkbox" | "radio";
  role?: string;
  checked?: boolean;
  enabled?: boolean;
  submenu?: MenuItemConstructorOptions[];
  accelerator?: string;
  toolTip?: string;
  click?: (menuItem: { checked: boolean }) => void;
}

export const app: {
  on: (event: string, listener: (...args: any[]) => void) => void;
  off: (event: string, listener: (...args: any[]) => void) => void;
} = {
  on() {
    // The shim is never executed; it exists only for type-checking.
  },
  off() {
    // The shim is never executed; it exists only for type-checking.
  },
};

export const clipboard: {
  writeText: (text: string) => void;
} = {
  writeText() {
    // The shim is never executed; it exists only for type-checking.
  },
};

export const globalShortcut: {
  register: (accelerator: string, callback: () => void) => boolean;
  unregister: (accelerator: string) => void;
  isRegistered: (accelerator: string) => boolean;
} = {
  register() {
    // The shim is never executed; it exists only for type-checking.
    return false;
  },
  unregister() {
    // The shim is never executed; it exists only for type-checking.
  },
  isRegistered() {
    // The shim is never executed; it exists only for type-checking.
    return false;
  },
};
