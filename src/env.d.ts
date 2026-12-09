import { XCastAPI } from '../electron/types';

declare global {
  interface Window {
    xcast: XCastAPI;
  }
}

export {};
