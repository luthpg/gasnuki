export type RemoveReturnType<T> = {
  [P in keyof T]: T[P] extends (...args: infer A) => unknown
    ? (...args: A) => void
    : T[P];
};

type _AppsScriptRunMethods = RemoveReturnType<ServerScripts> & {
  /**
   * Sets a callback function to run if the server-side function returns successfully.
   */
  withSuccessHandler: <T = string | number | boolean | undefined, U = unknown>(
    callback: (returnValues: T, userObject?: U) => void,
  ) => _AppsScriptRun;
  /**
   * Sets a callback function to run if the server-side function throws an exception.
   */
  withFailureHandler: <U = unknown>(
    callback: (error: Error, userObject?: U) => void,
  ) => _AppsScriptRun;
  /**
   * Sets an object to pass as a second parameter to the success and failure handlers.
   */
  withUserObject: <U = unknown>(userObject: U) => _AppsScriptRun;
};

/* __GASNUKI_LOOSE_RUN_START__ */
type _AppsScriptRun = _AppsScriptRunMethods & {
  /**
   * @deprecated Calling untyped server functions via an arbitrary string index signature
   * is deprecated and will be removed in v1.0.0. Enable `strictRunTypes: true` to catch
   * typos at compile time.
   */
  [key: string]: (...args: unknown[]) => unknown;
};
/* __GASNUKI_LOOSE_RUN_END__ */

interface _AppsScriptHostEditor {
  /**
   * Switches browser focus from the dialog or sidebar back to the Google Docs, Sheets, Slides, or Forms editor.
   * Available in dialogs and sidebars (including Editor Add-ons); not applicable in Web Apps or Google Workspace Add-ons.
   */
  focus: () => void;
}

interface _AppsScriptHost {
  /**
   * Provides the host domain so scripts (such as Google Picker) can set their origin correctly.
   */
  readonly origin: string;
  /**
   * Closes the current dialog or sidebar.
   * Available in dialogs and sidebars (including Editor Add-ons); not applicable in Web Apps or Google Workspace Add-ons.
   */
  close: () => void;
  /**
   * Controls focus on the host Google editor.
   * Available in dialogs and sidebars (including Editor Add-ons); not applicable in Web Apps or Google Workspace Add-ons.
   */
  editor: _AppsScriptHostEditor;
  /**
   * Sets the height of the current custom dialog in pixels.
   * Available in custom dialogs only (sidebars cannot be resized).
   */
  setHeight: (height: number) => void;
  /**
   * Sets the width of the current custom dialog in pixels.
   * Available in custom dialogs only (sidebars cannot be resized).
   */
  setWidth: (width: number) => void;
}

type _AppsScriptHistoryFunction = (
  stateObject: object | null,
  params?: object | null,
  hash?: string | null,
) => void;

interface _WebAppLocationType {
  hash: string;
  parameter: Record<string, string>;
  parameters: Record<string, string[]>;
}

export declare interface GoogleClientSideApi {
  script: {
    /**
     * Asynchronous client-side API for calling server-side Apps Script functions.
     * Available in HTML Service pages (Web Apps, dialogs, sidebars, and Editor Add-ons).
     * Not available in Google Workspace Add-ons (CardService).
     */
    run: _AppsScriptRun;
    /**
     * Asynchronous client-side API for interacting with dialogs or sidebars in Google Docs, Sheets, Slides, or Forms (including Editor Add-ons).
     * `setHeight` and `setWidth` apply to custom dialogs only (sidebars cannot be resized).
     * Not intended for Web Apps (except `origin` in specific cases such as Google Picker) or Google Workspace Add-ons.
     */
    host: _AppsScriptHost;
    /**
     * Asynchronous client-side API for querying URL parameters and fragments.
     * Available in IFRAME Web Apps only; not intended for dialogs, sidebars, or add-ons.
     */
    url: {
      getLocation: (callback: (location: _WebAppLocationType) => void) => void;
    };
    /**
     * Asynchronous client-side API for interacting with browser history.
     * Available in IFRAME Web Apps only; not intended for dialogs, sidebars, or add-ons.
     */
    history: {
      push: _AppsScriptHistoryFunction;
      replace: _AppsScriptHistoryFunction;
      setChangeHandler: (
        callback: (e: {
          state: object | null;
          location: _WebAppLocationType;
        }) => void,
      ) => void;
    };
  };
}

declare global {
  const google: GoogleClientSideApi;
}
