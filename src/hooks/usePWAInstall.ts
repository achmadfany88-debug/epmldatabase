/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

// Module-level cache so the browser's beforeinstallprompt event isn't lost
// when the user navigates from the dashboard footer to the Install App page.
let cachedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let listenersBound = false;
const promptSubscribers = new Set<(prompt: BeforeInstallPromptEvent | null) => void>();
const installedSubscribers = new Set<() => void>();

function notifyPromptSubscribers() {
  promptSubscribers.forEach(cb => cb(cachedDeferredPrompt));
}

function bindGlobalPWAListeners() {
  if (typeof window === 'undefined' || listenersBound) return;
  listenersBound = true;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    cachedDeferredPrompt = e as BeforeInstallPromptEvent;
    notifyPromptSubscribers();
  });

  window.addEventListener('appinstalled', () => {
    cachedDeferredPrompt = null;
    notifyPromptSubscribers();
    installedSubscribers.forEach(cb => cb());
  });
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return (
    standaloneMedia ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function detectPlatform() {
  if (typeof window === 'undefined') {
    return { isIOS: false, isAndroid: false, isSafari: false };
  }
  const ua = window.navigator.userAgent.toLowerCase();
  const isIOS =
    /iphone|ipad|ipod/.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  const isAndroid = /android/.test(ua);
  const isSafari = /safari/.test(ua) && !/chrome|crios|fxios|edgios|edg|opera|opr/.test(ua);
  return { isIOS, isAndroid, isSafari };
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => cachedDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandalone());
  const [{ isIOS, isAndroid, isSafari }] = useState(() => detectPlatform());

  useEffect(() => {
    bindGlobalPWAListeners();
    setDeferredPrompt(cachedDeferredPrompt);
    setIsInstalled(detectStandalone());

    const handlePromptChange = (prompt: BeforeInstallPromptEvent | null) => {
      setDeferredPrompt(prompt);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    promptSubscribers.add(handlePromptChange);
    installedSubscribers.add(handleInstalled);

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const handleMediaChange = (e: MediaQueryListEvent) => {
      if (e.matches) setIsInstalled(true);
    };
    mediaQuery?.addEventListener?.('change', handleMediaChange);

    return () => {
      promptSubscribers.delete(handlePromptChange);
      installedSubscribers.delete(handleInstalled);
      mediaQuery?.removeEventListener?.('change', handleMediaChange);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = deferredPrompt || cachedDeferredPrompt;
    if (!promptEvent) return 'unavailable';
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        cachedDeferredPrompt = null;
        setDeferredPrompt(null);
        setIsInstalled(true);
        notifyPromptSubscribers();
      }
      return outcome;
    } catch {
      cachedDeferredPrompt = null;
      setDeferredPrompt(null);
      notifyPromptSubscribers();
      return 'unavailable';
    }
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isAndroid,
    isSafari,
    install
  };
}
