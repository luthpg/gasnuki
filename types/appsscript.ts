export type RemoveReturnType<T> = {
  [P in keyof T]: T[P] extends (...args: infer A) => unknown
    ? (...args: A) => void
    : T[P];
};

type _AppsScriptRunMethods = {
  withSuccessHandler: <T = string | number | boolean | undefined, U = unknown>(
    callback: (returnValues: T, userObject?: U) => void,
  ) => _AppsScriptRun;
  withFailureHandler: <U = unknown>(
    callback: (error: Error, userObject?: U) => void,
  ) => _AppsScriptRun;
  withUserObject: <U = unknown>(userObject: U) => _AppsScriptRun;
};

type _AppsScriptRun = _AppsScriptRunMethods & {
  [key: string]: (...args: unknown[]) => unknown;
};

interface _AppsScriptHostEditor {
  focus: () => void;
}

interface _AppsScriptHost {
  readonly origin: string;
  close: () => void;
  editor: _AppsScriptHostEditor;
  setHeight: (height: number) => void;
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
    run: _AppsScriptRun;
    host: _AppsScriptHost;
    url: {
      getLocation: (callback: (location: _WebAppLocationType) => void) => void;
    };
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
