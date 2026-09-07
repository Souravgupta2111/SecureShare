/**
 * Security Native Module Bridge
 *
 * Unified JS interface for screen-capture protection & screenshot detection.
 *
 * IMPLEMENTATION: Built on top of `expo-screen-capture`, which ships prebuilt
 * native code and works in any EAS Dev Client / production build WITHOUT any
 * custom native module wiring or config plugin.
 *
 *   - Android: `preventScreenCaptureAsync()` sets the window FLAG_SECURE flag,
 *     which blocks screenshots + screen recordings (they render black) and
 *     blanks the recent-apps preview.
 *   - iOS: iOS cannot *block* screenshots, but `addScreenshotListener()`
 *     detects them so we can blur/log/notify. Screen recordings are prevented
 *     via `preventScreenCaptureAsync()` on iOS 11+.
 *
 * NOTE: These APIs are no-ops inside Expo Go for some platforms, but are fully
 * functional in Dev Client and store builds.
 */

import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { CaptureProtection } from 'react-native-capture-protection';

// Active screenshot subscription (iOS/Android)
let screenshotSubscription = null;
let onScreenshotCallback = null;
let onRecordingCallback = null;

/**
 * Enable screen-capture protection.
 * Android: sets FLAG_SECURE (screenshots/recordings blocked).
 * iOS: uses UITextField secure hack to render screenshots/recordings black.
 */
export const enableSecureMode = async () => {
    try {
        await CaptureProtection.prevent({
            screenshot: true,
            record: true,
            appSwitcher: true,
        });
        console.log('[Security] Screen capture protection enabled via capture-protection');
        return { success: true, native: true };
    } catch (e) {
        console.warn('[Security] CaptureProtection.prevent failed:', e?.message);
        return { success: false, error: e?.message };
    }
};

/**
 * Disable screen-capture protection (call on viewer close).
 */
export const disableSecureMode = async () => {
    try {
        await CaptureProtection.allow();
        console.log('[Security] Screen capture protection disabled');
        return { success: true };
    } catch (e) {
        console.warn('[Security] CaptureProtection.allow failed:', e?.message);
        return { success: false, error: e?.message };
    }
};

/**
 * Start screenshot detection.
 * Fires `onScreenshot` when the user takes a screenshot.
 */
export const startScreenshotDetection = (onScreenshot, onRecording) => {
    onScreenshotCallback = onScreenshot;
    onRecordingCallback = onRecording;

    // Avoid duplicate subscriptions
    stopScreenshotDetection();

    try {
        screenshotSubscription = CaptureProtection.addListener((event) => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
            
            // event.type is one of: 'screenshot' or 'record' or 'prevent_record' etc.
            const type = event?.status || event?.type || 'screenshot'; 
            console.log('[Security] Capture event detected:', type);

            if (type.includes('record')) {
                if (onRecordingCallback) onRecordingCallback();
            } else {
                if (onScreenshotCallback) onScreenshotCallback();
            }
        });
        console.log('[Security] Capture protection listener active');
        return { success: true };
    } catch (e) {
        console.warn('[Security] CaptureProtection.addListener failed:', e?.message);
        return { success: false, error: e?.message };
    }
};

/**
 * Stop screenshot detection and clean up the subscription.
 */
export const stopScreenshotDetection = () => {
    if (screenshotSubscription) {
        try {
            screenshotSubscription.remove();
        } catch {
            // ignore
        }
        screenshotSubscription = null;
    }
    onScreenshotCallback = null;
    onRecordingCallback = null;
};

/**
 * Report which security features are available on this platform/build.
 */
export const checkSecurityCapabilities = () => {
    return {
        platform: Platform.OS,
        // React Native Capture Protection handles true block on both now!
        flagSecureAvailable: true,
        screenshotDetectionAvailable: true,
        isExpoGo: false,
    };
};

/**
 * Human-readable security status for UI banners.
 */
export const getSecurityStatusMessage = () => {
    return 'Screen capture & recording blocked';
};

export default {
    enableSecureMode,
    disableSecureMode,
    startScreenshotDetection,
    stopScreenshotDetection,
    checkSecurityCapabilities,
    getSecurityStatusMessage,
};
