import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Redirect, router, useLocalSearchParams, type Href } from "expo-router";
import { Screen } from "@/components/Screen";
import { useAuth } from "@/auth/AuthContext";
import { getApiErrorMessage } from "@/services/api";
import { colors } from "@/theme";

function getReturnDestination(value?: string | string[]): Href {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (candidate === "/indicators" || candidate === "/settings/notifications" || (candidate && /^\/reports\/\d+$/.test(candidate))) return candidate as Href;
  return "/indicators";
}

export default function LoginScreen() {
  const { token, isLoading, storageError, signIn } = useAuth();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string | string[] }>();
  const destination = getReturnDestination(returnTo);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  if (isLoading) return null;
  if (token) return <Redirect href={destination} />;

  async function submit() {
    setErrorMessage(null); setIsSubmitting(true);
    try { await signIn(email.trim(), password); router.replace(destination); }
    catch (error) { setErrorMessage(getApiErrorMessage(error)); }
    finally { setIsSubmitting(false); }
  }
  return <Screen>
    <View style={styles.intro}>
      <Text style={styles.eyebrow}>REPORTA COTIA</Text>
      <Text style={styles.heading}>Acompanhe sua cidade.</Text>
      <Text style={styles.subtitle}>Entre na sua conta para consultar os indicadores públicos e receber atualizações das denúncias.</Text>
    </View>
    <View style={styles.form}>
      <Text style={styles.label}>E-mail</Text>
      <TextInput autoCapitalize="none" autoComplete="email" keyboardType="email-address" onChangeText={setEmail} placeholder="voce@email.com" style={styles.input} value={email} />
      <Text style={styles.label}>Senha</Text>
      <TextInput autoComplete="password" onChangeText={setPassword} onSubmitEditing={submit} placeholder="Sua senha" secureTextEntry style={styles.input} value={password} />
      {storageError ? <Text style={styles.error}>Não foi possível acessar o armazenamento seguro: {storageError}</Text> : null}
      {errorMessage ? <Text style={styles.error}>{errorMessage}</Text> : null}
      <Pressable accessibilityRole="button" disabled={isSubmitting || !email || !password} onPress={submit} style={[styles.button, (isSubmitting || !email || !password) && styles.buttonDisabled]}>
        {isSubmitting ? <ActivityIndicator color={colors.surface} /> : <Text style={styles.buttonText}>Entrar</Text>}
      </Pressable>
    </View>
  </Screen>;
}
const styles = StyleSheet.create({
  intro: { gap: 10, paddingTop: 36 }, eyebrow: { color: colors.primary, fontSize: 12, fontWeight: "800" }, heading: { color: colors.ink, fontSize: 30, fontWeight: "800" }, subtitle: { color: colors.muted, fontSize: 16, lineHeight: 23 },
  form: { gap: 10, marginTop: 20 }, label: { color: colors.ink, fontSize: 14, fontWeight: "700" },
  input: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 12, borderWidth: 1, color: colors.ink, fontSize: 16, minHeight: 50, paddingHorizontal: 14 },
  error: { color: colors.danger, fontSize: 14, lineHeight: 20 },
  button: { alignItems: "center", backgroundColor: colors.primary, borderRadius: 12, justifyContent: "center", marginTop: 8, minHeight: 52 },
  buttonDisabled: { opacity: 0.55 }, buttonText: { color: colors.surface, fontSize: 16, fontWeight: "700" },
});
