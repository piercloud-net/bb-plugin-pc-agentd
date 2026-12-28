// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// The three modules a plugin imports but does not carry: bb provides them at build
// time, so this repository has no dependency to type them from. They are declared
// here as shallowly as the app uses them: this file keeps the plugin's own code
// typed, it does not describe bb's surface twice.

declare module "react" {
  // Component is the ONE reason this plugin has a class: a page inside a navPanel must not paint
  // nothing when its own render throws, and getDerivedStateFromError has no hook form
  // (src/app.ts's PaneBoundary).
  export const Component: any;
  export const Fragment: any;
  export const createElement: any;
  export const useCallback: any;
  export const useEffect: any;
  export const useState: (first?: any) => [any, (next: ((now: any) => any) | {} | null | undefined) => void];
  export const useSyncExternalStore: any;
  // For src/ago-time.ts, whose press stops at the time.
  export type MouseEvent = { stopPropagation(): void };
}

// react-dom, for the one thing this plugin does with it: render the name chip INTO the seat the
// piercloud's bb draws for it (src/app.ts's SEAT_ATTR), so the page's own row places the chip and
// the chip's React (its menu, its open state, its cleanup) stays this plugin's.
declare module "react-dom" {
  export const createPortal: any;
}

declare module "@get-bb/plugin-sdk/app" {
  export const definePluginApp: any;
  export const experimental_usePluginId: any;
  export const useBbContext: any;
  export const useBbNavigate: any;
  export const useRpc: any;
  export const useSdk: any;
  export const useComposer: any;
  export const experimental_useThreadExtensionState: any;
  export const experimental_CollapsibleStackCard: any;
  export const Markdown: any;
}
