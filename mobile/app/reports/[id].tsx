import React, { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { Screen } from "@/components/Screen";
import { useAuth } from "@/auth/AuthContext";
import api, { getApiErrorMessage } from "@/services/api";
import { colors } from "@/theme";

type Report = {
  id: number;
  titulo: string;
  descricao: string;
  categoria: string;
  bairro?: string | null;
  localizacao?: string | null;
  status: string;
  resolucaoStatus?: string;
  setorResponsavel?: string | null;
  updatedAt?: string;
};

const statusLabels: Record<string, string> = {
  aberta: "Aberta",
  em_andamento: "Em andamento",
  resolvida: "Resolvida",
  pendente: "Em moderação",
  rejeitada: "Rejeitada",
};

export default function ReportDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { token, isLoading: authLoading } = useAuth();
  const [report, setReport] = useState<Report | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!token || !id || !/^\d+$/.test(id)) {
      setIsLoading(false);
      setErrorMessage("O identificador da denúncia é inválido.");
      return;
    }
    api
      .get<Report>(`/denuncia/${id}`)
      .then((response) => setReport(response.data))
      .catch((error: unknown) => setErrorMessage(getApiErrorMessage(error)))
      .finally(() => setIsLoading(false));
  }, [id, token]);

  if (authLoading) return null;
  if (!token) return <Redirect href="/login" />;

  return (
    <Screen>
      {isLoading ? (
        <ActivityIndicator color={colors.primary} size="large" />
      ) : errorMessage ? (
        <Text style={styles.error}>{errorMessage}</Text>
      ) : report ? (
        <View style={styles.card}>
          <Text style={styles.eyebrow}>{report.categoria}</Text>
          <Text style={styles.heading}>{report.titulo}</Text>
          <View style={styles.status}>
            <Text style={styles.statusText}>
              {statusLabels[report.resolucaoStatus || report.status] ||
                report.resolucaoStatus ||
                report.status}
            </Text>
          </View>
          <Text style={styles.description}>{report.descricao}</Text>
          {report.localizacao || report.bairro ? (
            <Text style={styles.meta}>
              {[report.localizacao, report.bairro].filter(Boolean).join(" · ")}
            </Text>
          ) : null}
          {report.setorResponsavel ? (
            <Text style={styles.meta}>
              Setor responsável: {report.setorResponsavel}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 16,
    borderWidth: 1,
    gap: 14,
    padding: 18,
  },
  eyebrow: { color: colors.primary, fontSize: 13, fontWeight: "700" },
  heading: { color: colors.ink, fontSize: 23, fontWeight: "800" },
  status: {
    alignSelf: "flex-start",
    backgroundColor: colors.primaryLight,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  statusText: { color: colors.primary, fontSize: 13, fontWeight: "700" },
  description: { color: colors.ink, fontSize: 16, lineHeight: 24 },
  meta: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  error: { color: colors.danger, fontSize: 15, lineHeight: 22 },
});
