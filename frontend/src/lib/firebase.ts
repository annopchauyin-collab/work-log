import { initializeApp } from 'firebase/app';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { api } from '../api/client';

const firebaseConfig = {
  apiKey: 'AIzaSyAuZvQBoqS6KL6aPQWqU5CMwCltb767nhY',
  authDomain: 'work-log-6c0f6.firebaseapp.com',
  projectId: 'work-log-6c0f6',
  storageBucket: 'work-log-6c0f6.firebasestorage.app',
  messagingSenderId: '1065319056480',
  appId: '1:1065319056480:web:3d0f2abdcffab938c4af05',
  measurementId: 'G-QJYL5XBY0F',
};

const VAPID_PUBLIC_KEY =
  'BIcXmji-ibDgN98x-tUWwvvDRXylgqkaFjndgjMsek2vkSOeEkn194seF8oEe9C6mzI4WD9KJU5St1Jlk6fcVEw';

const app = initializeApp(firebaseConfig);

export function isDesktopBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
  const isAndroid = /Android/i.test(ua);
  return !isIos && !isAndroid;
}

export function isIosBrowserWithoutPwa(): boolean {
  const ua = window.navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return isIos && !isStandalone;
}

export function detectDeviceLabel(): string {
  const ua = window.navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone PWA';
  if (/iPad/i.test(ua)) return 'iPad PWA';
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac/i.test(ua)) return 'macOS Browser';
  if (/Windows/i.test(ua)) return 'Windows Browser';
  if (/Linux/i.test(ua)) return 'Linux Browser';
  return 'Web Browser';
}

export async function requestAndRegisterFcmToken(): Promise<{ ok: boolean; message: string }> {
  if (isIosBrowserWithoutPwa()) {
    return {
      ok: false,
      message: 'บน iPhone กรุณาติดตั้งแอปผ่าน Safari → Share → Add to Home Screen แล้วเปิดจากไอคอนบนหน้าจอโฮมก่อนเปิดแจ้งเตือนครับ',
    };
  }

  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    return {
      ok: false,
      message: 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน (ต้องเปิดผ่าน HTTPS)',
    };
  }

  const supported = await isSupported().catch(() => false);
  if (!supported) {
    return {
      ok: false,
      message: 'อุปกรณ์หรือเบราว์เซอร์นี้ยังไม่รองรับ Firebase Cloud Messaging',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      message: 'ไม่ได้รับอนุญาตการแจ้งเตือน กรุณาเปิดสิทธิ์แจ้งเตือนในการตั้งค่าเบราว์เซอร์/iOS',
    };
  }

  const registration = await navigator.serviceWorker.register('./sw.js');
  await navigator.serviceWorker.ready;

  const messaging = getMessaging(app);
  const token = await getToken(messaging, {
    vapidKey: VAPID_PUBLIC_KEY,
    serviceWorkerRegistration: registration,
  });

  if (!token) {
    return { ok: false, message: 'ไม่สามารถสร้าง FCM Token ได้' };
  }

  await api.registerFcmToken(token, detectDeviceLabel());
  return { ok: true, message: 'เปิดรับการแจ้งเตือนบนอุปกรณ์นี้เรียบร้อยแล้ว' };
}

export async function syncDesktopFcmTokenIfGranted(): Promise<void> {
  if (!isDesktopBrowser()) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (!('serviceWorker' in navigator)) return;

  try {
    const supported = await isSupported().catch(() => false);
    if (!supported) return;

    const registration = await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;

    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey: VAPID_PUBLIC_KEY,
      serviceWorkerRegistration: registration,
    });

    if (token) {
      await api.registerFcmToken(token, detectDeviceLabel());
    }
  } catch {
    // Ignore background token sync errors on desktop
  }
}

export function showDesktopForegroundNotification(options: {
  title?: string;
  body?: string;
  notificationId?: number | null;
  onOpen?: (notificationId: number | null) => void;
}): void {
  if (!isDesktopBrowser()) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const title = options.title || 'Worklog Hub';
  const body = options.body || '';
  const notifId = options.notificationId ?? null;

  try {
    const notification = new Notification(title, {
      body,
      icon: './icons/icon-192.png',
      tag: notifId ? `worklog-${notifId}` : 'worklog-notification',
    });

    notification.onclick = () => {
      window.focus();
      notification.close();
      options.onOpen?.(notifId);
    };
  } catch {
    // Fallback to Service Worker notification if window Notification constructor is blocked
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((registration) =>
          registration.showNotification(title, {
            body,
            icon: './icons/icon-192.png',
            badge: './icons/favicon-32.png',
            tag: notifId ? `worklog-${notifId}` : 'worklog-notification',
            data: {
              notification_id: notifId ? String(notifId) : '',
              url: notifId ? `./?notification=${notifId}` : './',
            },
          })
        )
        .catch(() => {});
    }
  }
}

export async function listenForegroundMessages(
  onReceive: (payload: { title?: string; body?: string; data?: Record<string, string> }) => void
): Promise<() => void> {
  const supported = await isSupported().catch(() => false);
  if (!supported) return () => {};
  const messaging = getMessaging(app);
  return onMessage(messaging, (payload) => {
    onReceive({
      title: payload.notification?.title,
      body: payload.notification?.body,
      data: payload.data,
    });
  });
}
