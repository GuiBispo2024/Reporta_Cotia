import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { Redirect } from "expo-router";
import { Screen } from "@/components/Screen";
import { useAuth } from "@/auth/AuthContext";
import { getNotificationPermissionStatus, getNotificationPreferences, registerForPushNotifications, saveNotificationPreferences, syncRegisteredPushSubscription } from "@/services/notificationsService";
import { getApiErrorMessage } from "@/services/api";
import { colors } from "@/theme";
import type { NotificationPreferences } from "@/types/notifications";

const categories: Array<{ key: keyof NotificationPreferences; title: string; description: string }> = [
  { key: "reportUpdates", title: "Atualizações das minhas denúncias", description: "Mudanças de situação, andamento e conclusão." },
  { key: "communityUpdates", title: "Novidades da comunidade", description: "Avisos e destaques públicos de Cotia." },
  { key: "announcements", title: "Comunicados", description: "Informações importantes sobre o aplicativo." },
];
export default function NotificationSettingsScreen() {
  const { token, isLoading: authLoading } = useAuth();
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [permissionStatus, setPermissionStatus] = useState("Verificando…");
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isRegistering, setIsRegistering] = useState(false);
  useEffect(() => {
    getNotificationPreferences().then(async (savedPreferences) => {
      setPreferences(savedPreferences);
      await syncRegisteredPushSubscription();
    }).catch((error: unknown) => setErrorMessage(getApiErrorMessage(error)));
    getNotificationPermissionStatus().then(setPermissionStatus).catch((error: unknown) => setPermissionStatus(getApiErrorMessage(error)));
  }, []);
  if (authLoading) return null;
  if (!token) return <Redirect href="/login" />;
  async function toggle(key: keyof NotificationPreferences, value: boolean) {
    if (!preferences) return;
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    setErrorMessage(null);
    try { await saveNotificationPreferences(next); }
    catch (error) { setPreferences(preferences); setErrorMessage(getApiErrorMessage(error)); }
  }
  async function enablePush() {
    setIsRegistering(true); setErrorMessage(null); setPushMessage(null);
    try {
      await registerForPushNotifications();
      setPermissionStatus("granted");
      setPushMessage("Este dispositivo está pronto para receber notificações push.");
    } catch (error) {
      const message = getApiErrorMessage(error);
      const currentPermission = await getNotificationPermissionStatus().catch(() => "unknown");
      setPermissionStatus(currentPermission); setPushMessage(message);
      if (message.includes("permissão foi negada")) Alert.alert("Notificações desativadas", "Permita notificações nas configurações do dispositivo para receber atualizações.", [
        { text: "Agora não", style: "cancel" },
        { text: "Abrir configurações", onPress: () => void Linking.openSettings() },
      ]);
    } finally { setIsRegistering(false); }
  }
  const permissionDenied = permissionStatus === "denied";
  return <Screen>
    <View style={styles.intro}>
      <Text style={styles.heading}>Escolha seus alertas</Text>
      <Text style={styles.description}>Suas preferências são salvas neste dispositivo. A permissão do sistema controla se o app pode exibir notificações.</Text>
    </View>
    <View style={styles.card}>
      {categories.map((category, index) => <View key={category.key} style={[styles.preference, index > 0 && styles.divider]}>
        <View style={styles.preferenceText}><Text style={styles.preferenceTitle}>{category.title}</Text><Text style={styles.description}>{category.description}</Text></View>
        <Switch accessibilityLabel={category.title} disabled={!preferences} onValueChange={(value) => void toggle(category.key, value)} thumbColor={Platform.OS === "android" ? colors.surface : undefined} trackColor={{ false: colors.border, true: colors.primary }} value={preferences?.[category.key] ?? false} />
      </View>)}
    </View>
    <View style={styles.card}>
      <Text style={styles.preferenceTitle}>Permissão do dispositivo</Text>
      <Text style={styles.description}>Estado: {permissionStatus}. Android 13 ou superior e iOS solicitam autorização em tempo de execução.</Text>
      <Pressable accessibilityRole="button" disabled={isRegistering} onPress={() => permissionDenied ? void Linking.openSettings() : void enablePush()} style={styles.button}>
        {isRegistering ? <ActivityIndicator color={colors.surface} /> : <Text style={styles.buttonText}>{permissionDenied ? "Abrir configurações" : "Ativar notificações"}</Text>}
      </Pressable>
      {pushMessage ? <Text style={styles.description}>{pushMessage}</Text> : null}
    </View>
    {errorMessage ? <Text style={styles.error}>{errorMessage}</Text> : null}
  </Screen>;
}
const styles = StyleSheet.create({
  intro: { gap: 8 }, heading: { color: colors.ink, fontSize: 24, fontWeight: "800" }, description: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 16, borderWidth: 1, gap: 14, padding: 16 },
  preference: { alignItems: "center", flexDirection: "row", gap: 12 }, preferenceText: { flex: 1, gap: 4 }, preferenceTitle: { color: colors.ink, fontSize: 15, fontWeight: "700" },
  divider: { borderTopColor: colors.border, borderTopWidth: 1, paddingTop: 14 }, button: { alignItems: "center", backgroundColor: colors.primary, borderRadius: 11, justifyContent: "center", minHeight: 48 },
  buttonText: { color: colors.surface, fontSize: 15, fontWeight: "700" }, error: { color: colors.danger, fontSize: 14, lineHeight: 20 },
});
