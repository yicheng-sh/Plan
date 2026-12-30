import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { logger } from '@/utils/logger';

export const NATIVE_BACK_EVENT = 'cipherchat:native-back';
export const DEFAULT_DOUBLE_BACK_EXIT_MS = 2000;

export type NativeBackAction =
  | 'minimize-call'
  | 'consumed'
  | 'back-to-list'
  | 'minimize-app'
  | 'prompt-exit';

export interface NativeBackContext {
  hasExpandedCall: boolean;
  consumedByOverlayOrSelection: boolean;
  hasActiveConversation: boolean;
  nowMs: number;
  lastBackPressAtMs: number;
  doublePressWindowMs?: number;
}

export interface NativeAppBridgeHandlers {
  onBackground: () => void;
  onForeground: () => void;
  hasExpandedCall: () => boolean;
  minimizeCall: () => void;
  hasActiveConversation: () => boolean;
  exitActiveConversation: () => void;
  showExitPrompt: () => void;
}

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getNativePlatform(): string {
  try {
    return Capacitor.getPlatform();
  } catch {
    return 'web';
  }
}

/**
 * Pure priority resolver for Android hardware back button:
 * 1. Minimize full-screen call to PiP
 * 2. Close open dialog / drawer / lightbox or exit multi-select mode
 * 3. Return from chat window to conversation sidebar
 * 4. Double-press within window minimizes app instead of killing it
 */
export function decideNativeBackAction(ctx: NativeBackContext): NativeBackAction {
  if (ctx.hasExpandedCall) {
    return 'minimize-call';
  }
  if (ctx.consumedByOverlayOrSelection) {
    return 'consumed';
  }
  if (ctx.hasActiveConversation) {
    return 'back-to-list';
  }
  const windowMs = ctx.doublePressWindowMs ?? DEFAULT_DOUBLE_BACK_EXIT_MS;
  if (ctx.lastBackPressAtMs > 0 && ctx.nowMs - ctx.lastBackPressAtMs <= windowMs) {
    return 'minimize-app';
  }
  return 'prompt-exit';
}

export async function syncNativeStatusBar(theme: 'light' | 'dark'): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await StatusBar.setStyle({
      style: theme === 'dark' ? Style.Dark : Style.Light
    });
    if (getNativePlatform() === 'android') {
      await StatusBar.setBackgroundColor({
        color: theme === 'dark' ? '#0f172a' : '#f8fafc'
      });
    }
  } catch (err) {
    logger.warn('native', 'status_bar', '同步原生状态栏主题失败', { theme }, err);
  }
}

export async function triggerNativeHaptic(kind: 'light' | 'medium' | 'heavy' = 'light'): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    const style =
      kind === 'heavy'
        ? ImpactStyle.Heavy
        : kind === 'medium'
          ? ImpactStyle.Medium
          : ImpactStyle.Light;
    await Haptics.impact({ style });
  } catch (err) {
    logger.debug('native', 'haptics', '触发原生触感反馈失败', { kind }, err);
  }
}

export async function hideNativeSplash(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await SplashScreen.hide();
  } catch (err) {
    logger.debug('native', 'splash', '隐藏原生启动屏失败', undefined, err);
  }
}

function dispatchNativeBackOverlayCheck(): boolean {
  if (typeof window === 'undefined') return false;
  const ev = new CustomEvent(NATIVE_BACK_EVENT, { cancelable: true });
  window.dispatchEvent(ev);
  return ev.defaultPrevented;
}

export async function initNativeAppBridge(handlers: NativeAppBridgeHandlers): Promise<() => void> {
  if (!isNativePlatform()) {
    return () => {};
  }

  const platform = getNativePlatform();
  let lastBackPressAt = 0;

  const stateListener = await CapacitorApp.addListener('appStateChange', ({ isActive }) => {
    if (isActive) {
      handlers.onForeground();
      logger.debug('native', 'app_state', '应用切回前台');
    } else {
      handlers.onBackground();
      logger.debug('native', 'app_state', '应用退至后台');
    }
  });

  // Hardware back button & minimizeApp exist exclusively on Android; skip on iOS to avoid unimplemented plugin calls.
  const backListener =
    platform === 'android'
      ? await CapacitorApp.addListener('backButton', () => {
          const now = Date.now();
          const hasExpandedCall = handlers.hasExpandedCall();
          const consumedByOverlayOrSelection = !hasExpandedCall && dispatchNativeBackOverlayCheck();
          const action = decideNativeBackAction({
            hasExpandedCall,
            consumedByOverlayOrSelection,
            hasActiveConversation: handlers.hasActiveConversation(),
            nowMs: now,
            lastBackPressAtMs: lastBackPressAt
          });

          if (action === 'minimize-call') {
            handlers.minimizeCall();
            lastBackPressAt = 0;
            return;
          }
          if (action === 'consumed') {
            lastBackPressAt = 0;
            return;
          }
          if (action === 'back-to-list') {
            handlers.exitActiveConversation();
            lastBackPressAt = 0;
            return;
          }
          if (action === 'minimize-app') {
            lastBackPressAt = 0;
            void CapacitorApp.minimizeApp().catch((err) => {
              logger.warn('native', 'back_button', '应用退至后台失败', undefined, err);
            });
            return;
          }

          lastBackPressAt = now;
          handlers.showExitPrompt();
        })
      : null;

  logger.info('native', 'init_bridge', '已挂载原生生命周期与返回键桥接', {
    platform
  });

  return () => {
    void stateListener.remove();
    if (backListener) {
      void backListener.remove();
    }
  };
}
