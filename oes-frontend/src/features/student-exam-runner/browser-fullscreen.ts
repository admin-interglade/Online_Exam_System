import { useCallback, useEffect, useState } from 'react';

/**
 * The Fullscreen API with feature detection (Safari still needs the webkit-prefixed names).
 * An object so a test can replace the browser.
 */

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export const fullscreenApi = {
  isSupported(): boolean {
    const doc = document as FullscreenDocument;
    const root = document.documentElement as FullscreenElement;
    const enabled = doc.fullscreenEnabled || (doc.webkitFullscreenEnabled ?? false);
    return (
      enabled &&
      (typeof root.requestFullscreen === 'function' ||
        typeof root.webkitRequestFullscreen === 'function')
    );
  },
  isActive(): boolean {
    const doc = document as FullscreenDocument;
    return (doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null) !== null;
  },
  /** Must be called from a click. Resolves true when the browser entered fullscreen. */
  async enter(): Promise<boolean> {
    const root = document.documentElement as FullscreenElement;
    try {
      if (typeof root.requestFullscreen === 'function') await root.requestFullscreen();
      else if (typeof root.webkitRequestFullscreen === 'function') {
        await root.webkitRequestFullscreen();
      } else return false;
    } catch {
      return false;
    }
    return fullscreenApi.isActive();
  },
  async exit(): Promise<void> {
    const doc = document as FullscreenDocument;
    try {
      if (typeof doc.exitFullscreen === 'function') await doc.exitFullscreen();
      else if (typeof doc.webkitExitFullscreen === 'function') await doc.webkitExitFullscreen();
    } catch {
      // Already out: nothing to do.
    }
  },
};

const CHANGE_EVENTS = ['fullscreenchange', 'webkitfullscreenchange'] as const;

export interface FullscreenState {
  supported: boolean;
  active: boolean;
  /** True when the last attempt to enter was refused by the browser. */
  refused: boolean;
  enter: () => Promise<boolean>;
}

export function useFullscreen(): FullscreenState {
  const [supported] = useState(() => fullscreenApi.isSupported());
  const [active, setActive] = useState(() => fullscreenApi.isActive());
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    const update = () => {
      setActive(fullscreenApi.isActive());
    };
    for (const name of CHANGE_EVENTS) document.addEventListener(name, update);
    return () => {
      for (const name of CHANGE_EVENTS) document.removeEventListener(name, update);
    };
  }, []);

  const enter = useCallback(async () => {
    const entered = await fullscreenApi.enter();
    setRefused(!entered);
    setActive(fullscreenApi.isActive());
    return entered;
  }, []);

  return { supported, active, refused, enter };
}
