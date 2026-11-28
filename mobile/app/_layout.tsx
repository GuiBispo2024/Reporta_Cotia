import React, { useCallback, useEffect, useRef, useState } from "react";
import { Stack, router, useRootNavigationState, type Href } from "expo-router";
import * as Notifications from "expo-notifications";
import { StatusBar } from "expo-status-bar";
import { AuthProvider, useAuth } from "@/auth/AuthContext";
import type { ReportNotificationData } from "@/types/notifications";
import { colors } from "@/theme";

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

function getNotificationDestination(data: ReportNotificationData): string | null {
  const reportId = data.reportId ?? data.denunciaId ?? data.id;
  if (reportId !== undefined && /^\d+$/.test(String(reportId))) return `/reports/${reportId}`;
  if (data.url) {
    try {
      const target = new URL(data.url);
      if (target.protocol === "reportacotia:") {
        const segments = [target.hostname, ...target.pathname.split("/")]
          .filter(Boolean)
          .map((segment) => decodeURIComponent(segment));
        const first = segments[0]?.toLowerCase();
        if (
          ["reports", "report", "denuncias", "denuncia"].includes(first) &&
          /^\d+$/.test(segments[1] || "")
        ) return `/reports/${segments[1]}`;
        if (first === "indicators") return "/indicators";
        if (first === "settings" && segments[1]?.toLowerCase() === "notifications") {
          return "/settings/notifications";
        }
      }
    } catch {
      return null;
    }
  }
  if (data.screen === "notification-settings") return "/settings/notifications";
  if (data.screen === "indicators" || data.type === "community_update") return "/indicators";
  return null;
}

function NotificationNavigation() {
  const { token, isLoading } = useAuth();
  const navigationState = useRootNavigationState();
  const pendingResponse = useRef<Notifications.NotificationResponse | null>(null);
  const lastHandledIdentifier = useRef<string | null>(null);
  const [queuedResponse, setQueuedResponse] = useState<Notifications.NotificationResponse | null>(null);

  const handleResponse = useCallback((response: Notifications.NotificationResponse) => {
    if (!navigationState?.key || isLoading) { pendingResponse.current = response; return; }
    const identifier = response.notification.request.identifier;
    if (identifier === lastHandledIdentifier.current) return;
    lastHandledIdentifier.current = identifier;
    const destination = getNotificationDestination(response.notification.request.content.data as ReportNotificationData);
    if (!destination) return;
    if (token) router.push(destination as Href);
    else router.push({ pathname: "/login", params: { returnTo: destination } });
  }, [isLoading, navigationState?.key, token]);

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
    Notifications.getLastNotificationResponseAsync().then((response) => { if (response) handleResponse(response); }).catch((error: unknown) => {
      console.error("Não foi possível ler a notificação inicial.", error);
    });
    return () => subscription.remove();
  }, [handleResponse]);

  useEffect(() => {
    if (!navigationState?.key || isLoading || !pendingResponse.current) return;
    const response = pendingResponse.current;
    pendingResponse.current = null;
    setQueuedResponse(response);
  }, [isLoading, navigationState?.key]);

  useEffect(() => {
    if (queuedResponse) { handleResponse(queuedResponse); setQueuedResponse(null); }
  }, [queuedResponse, handleResponse]);

  return null;
}

export default function RootLayout() {
  return <AuthProvider><NotificationNavigation /><StatusBar style="dark" /><Stack screenOptions={{ headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.ink, headerTitleStyle: { fontWeight: "700" }, contentStyle: { backgroundColor: colors.background } }}>
    <Stack.Screen name="index" options={{ headerShown: false }} />
    <Stack.Screen name="login" options={{ title: "Entrar" }} />
    <Stack.Screen name="indicators" options={{ title: "Indicadores públicos" }} />
    <Stack.Screen name="settings/notifications" options={{ title: "Notificações" }} />
    <Stack.Screen name="reports/[id]" options={{ title: "Detalhes da denúncia" }} />
  </Stack></AuthProvider>;
}
