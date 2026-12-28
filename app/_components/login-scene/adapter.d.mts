export interface LoginOptions {
  night: boolean;
  paused?: boolean;
  dialogue: (id: number) => string | undefined;
  /** Initial OR override, e.g. for custom password widgets. */
  passwordVisible?: boolean;
  viewportHeight?: () => number;
}
export interface LoginScene {
  setPaused(on: boolean): void;
  setNight(on: boolean, instant?: boolean): void;
  setPasswordVisible(on: boolean): void;
  sync(): void;
  resize(): void;
  destroy(): void;
}
export declare function mountLogin(root: HTMLElement, options: LoginOptions): LoginScene;
