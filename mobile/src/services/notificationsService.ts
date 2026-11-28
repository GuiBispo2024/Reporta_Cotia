import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import * as Device from "expo-device";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import api from "@/services/api";
import type { NotificationPreferences } from "@/types/notifications";

const PREFERENCES_KEY = "notification-preferences";
const PUSH_TOKEN_KEY = "expo-push-token";
export const defaultNotificationPreferences: NotificationPreferences = { reportUpdates: true, communityUpdates: true, announcements: true };

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  const stored = await AsyncStorage.getItem(PREFERENCES_KEY);
  if (!stored) return defaultNotificationPreferences;
  const parsed: unknown = JSON.parse(stored);
  if (typeof parsed !== "object" || parsed === null || !("reportUpdates" in parsed) || !("communityUpdates" in parsed) || !("announcements" in parsed) || typeof parsed.reportUpdates !== "boolean" || typeof parsed.communityUpdates !== "boolean" || typeof parsed.announcements !== "boolean") throw new Error("As preferências de notificação salvas são inválidas.");
  return parsed as NotificationPreferences;
}
export async function saveNotificationPreferences(preferences: NotificationPreferences): Promise<void> {
  const previous = await AsyncStorage.getItem(PREFERENCES_KEY);
  await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
  const token = await SecureStore.getItemAsync(PUSH_TOKEN_KEY);
  if (!token) return;
  try {
    await api.patch("/users/push-subscriptions/preferences", { token, preferences });
  } catch (error) {
    if (previous === null) await AsyncStorage.removeItem(PREFERENCES_KEY);
    else await AsyncStorage.setItem(PREFERENCES_KEY, previous);
    throw error;
  }
}
export async function getNotificationPermissionStatus(): Promise<string> {
  return (await Notifications.getPermissionsAsync()).status;
}

export async function syncRegisteredPushSubscription(): Promise<boolean> {
  const token = await SecureStore.getItemAsync(PUSH_TOKEN_KEY);
  if (!token) return false;
  const platform = Platform.OS;
  if (platform !== "android" && platform !== "ios") {
    throw new Error("Notificações push não são compatíveis com esta plataforma.");
  }
  await api.put("/users/push-subscriptions", {
    token,
    platform,
    preferences: await getNotificationPreferences(),
  });
  return true;
}

export async function unregisterPushSubscription(): Promise<void> {
  const token = await SecureStore.getItemAsync(PUSH_TOKEN_KEY);
  if (!token) return;
  await api.delete("/users/push-subscriptions", { data: { token } });
  await SecureStore.deleteItemAsync(PUSH_TOKEN_KEY);
}

export async function registerForPushNotifications(): Promise<string> {
  if (!Device.isDevice) throw new Error("Notificações push precisam ser testadas em um dispositivo físico.");
  // Android 13+ only displays its runtime prompt after a channel exists.
  if (Platform.OS === "android") await Notifications.setNotificationChannelAsync("default", { name: "Atualizações", importance: Notifications.AndroidImportance.DEFAULT });
  const currentPermission = await Notifications.getPermissionsAsync();
  let finalStatus = currentPermission.status;
  if (finalStatus !== "granted" && currentPermission.canAskAgain) finalStatus = (await Notifications.requestPermissionsAsync()).status;
  if (finalStatus !== "granted") throw new Error("A permissão foi negada. Ative as notificações nas configurações do dispositivo.");
  const projectId = Constants.easConfig?.projectId || Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId || String(projectId).includes("$" + "{")) throw new Error("Configure EAS_PROJECT_ID após vincular o projeto com eas init.");
  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  await SecureStore.setItemAsync(PUSH_TOKEN_KEY, token);
  await syncRegisteredPushSubscription();
  return token;
}
