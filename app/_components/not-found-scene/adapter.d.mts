export interface NotFoundOptions {
  night: boolean;
  onPauseChange: (paused: boolean) => void;
}
export interface NotFoundScene {
  setNight(on: boolean, instant?: boolean): void;
  replay(): void;
  setPaused(on: boolean): void;
  destroy(): void;
}
export declare function mountNotFound(root: HTMLElement, options: NotFoundOptions): NotFoundScene;
