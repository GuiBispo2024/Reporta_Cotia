import React from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Redirect } from "expo-router";
import { useAuth } from "@/auth/AuthContext";
import { colors } from "@/theme";

export default function IndexScreen() {
  const { token, isLoading, storageError } = useAuth();
  if (!isLoading && !storageError) {
    return <Redirect href={token ? "/indicators" : "/login"} />;
  }
  return (
    <View style={styles.container}>
      {storageError ? (
        <Text style={styles.error}>
          Não foi possível acessar o armazenamento seguro: {storageError}
        </Text>
      ) : (
        <ActivityIndicator color={colors.primary} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    backgroundColor: colors.background,
    flex: 1,
    justifyContent: "center",
    padding: 24,
  },
  error: { color: colors.danger, fontSize: 15, textAlign: "center" },
});
