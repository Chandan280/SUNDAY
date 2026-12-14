// Dev-only: lets the UI render in a normal browser (vite dev) without the Tauri runtime.
if (!(window as any).__TAURI_INTERNALS__) {
  const label = window.location.hash.replace("#", "") || "dashboard";
  (window as any).__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { windowLabel: label, label } },
    invoke: async (cmd: string) => {
      if (cmd === "core_token") throw new Error("no tauri");
      if (cmd.startsWith("plugin:notification|is_permission_granted")) return true;
      return null;
    },
    transformCallback: () => 0,
    convertFileSrc: (s: string) => s,
  };
  (window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
}
export {};
