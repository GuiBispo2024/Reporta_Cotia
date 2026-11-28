import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Redirect, router } from "expo-router";
import { Screen } from "@/components/Screen";
import { BarChart } from "@/components/BarChart";
import { TrendChart } from "@/components/TrendChart";
import { useAuth } from "@/auth/AuthContext";
import { getPublicIndicators } from "@/services/indicatorsService";
import { getApiErrorMessage } from "@/services/api";
import { colors } from "@/theme";
import type { PublicIndicators } from "@/types/analytics";

function formatDate(value: string | null): string {
  if (!value) return "Ainda não processado";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(
    new Date(value),
  );
}

export default function IndicatorsScreen() {
  const { token, isLoading: authLoading, signOut } = useAuth();
  const [data, setData] = useState<PublicIndicators | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const load = useCallback(async (refresh = false) => {
    setErrorMessage(null);
    refresh ? setIsRefreshing(true) : setIsLoading(true);
    try {
      setData(await getPublicIndicators());
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error));
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (token) void load();
  }, [token, load]);

  if (authLoading) return null;
  if (!token) return <Redirect href="/login" />;

  async function logout() {
    try {
      await signOut();
      router.replace("/login");
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error));
    }
  }

  return (
    <Screen
      scrollProps={{
        refreshControl: (
          <RefreshControl
            onRefresh={() => void load(true)}
            refreshing={isRefreshing}
            tintColor={colors.primary}
          />
        ),
      }}
    >
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.eyebrow}>COTIA EM DADOS</Text>
          <Text style={styles.heading}>Indicadores públicos</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push("/settings/notifications")}
          style={styles.settingsButton}
        >
          <Text style={styles.settingsButtonText}>Alertas</Text>
        </Pressable>
      </View>

      {errorMessage ? (
        <View style={styles.messageCard}>
          <Text style={styles.error}>{errorMessage}</Text>
          <Pressable onPress={() => void load()}>
            <Text style={styles.action}>Tentar novamente</Text>
          </Pressable>
        </View>
      ) : null}

      {isLoading ? (
        <ActivityIndicator color={colors.primary} size="large" />
      ) : data ? (
        <>
          {data.status === "not_processed" ? (
            <View style={styles.messageCard}>
              <Text style={styles.messageTitle}>Indicadores em preparação</Text>
              <Text style={styles.messageText}>
                Ainda não há uma carga analítica publicada. Tente novamente
                mais tarde.
              </Text>
            </View>
          ) : null}
          <View style={styles.summaryCard}>
            <Text style={styles.summaryLabel}>Denúncias públicas</Text>
            <Text style={styles.summaryValue}>{data.summary.approved}</Text>
            <Text style={styles.summaryCaption}>
              {data.summary.resolutionRate}% resolvidas
            </Text>
            <Text style={styles.updated}>
              Atualizado em {formatDate(data.lastUpdatedAt)}
            </Text>
          </View>
          <View style={styles.metrics}>
            <Metric label="Abertas" value={data.summary.aberta} />
            <Metric label="Em andamento" value={data.summary.em_andamento} />
            <Metric label="Resolvidas" value={data.summary.resolvida} />
          </View>
          <BarChart
            emptyText="Sem dados de categorias."
            items={data.breakdown.categories.slice(0, 6)}
            title="Categorias mais recorrentes"
          />
          <BarChart
            emptyText="Sem dados de bairros."
            items={data.breakdown.neighborhoods.slice(0, 6)}
            title="Bairros com mais denúncias"
          />
          <TrendChart items={data.trend} />
          <Text style={styles.privacy}>
            Indicadores agregados de denúncias aprovadas. Dados atualizados em{" "}
            {formatDate(data.lastUpdatedAt)}.
          </Text>
        </>
      ) : null}

      <Pressable accessibilityRole="button" onPress={logout} style={styles.logout}>
        <Text style={styles.logoutText}>Sair</Text>
      </Pressable>
    </Screen>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricValue}>{value}</Text>
      <Text style={styles.metricLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { alignItems: "center", flexDirection: "row", gap: 10 },
  headerText: { flex: 1, gap: 4 },
  eyebrow: { color: colors.primary, fontSize: 11, fontWeight: "800" },
  heading: { color: colors.ink, fontSize: 23, fontWeight: "800" },
  settingsButton: {
    backgroundColor: colors.primaryLight,
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  settingsButtonText: { color: colors.primary, fontWeight: "700" },
  summaryCard: {
    backgroundColor: colors.primary,
    borderRadius: 18,
    gap: 5,
    padding: 20,
  },
  summaryLabel: { color: "#e4f1eb", fontSize: 14 },
  summaryValue: { color: colors.surface, fontSize: 38, fontWeight: "800" },
  summaryCaption: { color: colors.surface, fontSize: 15, fontWeight: "700" },
  updated: { color: "#e4f1eb", fontSize: 12, marginTop: 6 },
  metrics: { flexDirection: "row", gap: 8 },
  metric: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 12,
    borderWidth: 1,
    flex: 1,
    justifyContent: "center",
    minHeight: 82,
    paddingHorizontal: 6,
  },
  metricValue: { color: colors.ink, fontSize: 21, fontWeight: "800" },
  metricLabel: { color: colors.muted, fontSize: 11, textAlign: "center" },
  messageCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
    padding: 16,
  },
  messageTitle: { color: colors.ink, fontSize: 16, fontWeight: "700" },
  messageText: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  error: { color: colors.danger, fontSize: 14, lineHeight: 20 },
  action: { color: colors.primary, fontWeight: "700" },
  privacy: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  logout: { alignItems: "center", padding: 12 },
  logoutText: { color: colors.muted, fontSize: 14, fontWeight: "700" },
});
