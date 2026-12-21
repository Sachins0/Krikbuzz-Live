import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function usePushNotifications(matchId: string) {
  const [supported] = useState(
    () =>
      typeof window !== "undefined" &&
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window,
  );
  const [serverEnabled, setServerEnabled] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!supported) return;
    let active = true;
    api
      .getPushPublicKey()
      .then(async (res) => {
        if (!active) return;
        setServerEnabled(res.enabled);
        setPublicKey(res.publicKey);
        if (res.enabled) {
          const reg = await navigator.serviceWorker.ready;
          const existing = await reg.pushManager.getSubscription();
          if (active) setSubscribed(Boolean(existing));
        }
      })
      .catch(() => {
        // Offline or server not configured
      });
    return () => {
      active = false;
    };
  }, [supported]);

  const toggle = useCallback(async () => {
    if (!supported) {
      setFeedback("Push notifications are not supported in this browser.");
      return;
    }
    if (!serverEnabled || !publicKey) {
      setFeedback("Server VAPID push keys are not configured.");
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();

      if (existing) {
        await api.unsubscribePush(existing.endpoint).catch(() => undefined);
        await existing.unsubscribe();
        setSubscribed(false);
        setFeedback("Wicket alerts turned off.");
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setFeedback("Notification permission denied.");
        return;
      }

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error("Invalid browser push subscription");
      }

      await api.subscribePush({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        matchId,
      });
      setSubscribed(true);
      setFeedback("Wicket push alerts enabled!");
    } catch (err) {
      setFeedback((err as Error).message || "Could not update notification settings.");
    } finally {
      setBusy(false);
    }
  }, [supported, serverEnabled, publicKey, matchId]);

  return { supported, serverEnabled, subscribed, busy, feedback, toggle };
}
