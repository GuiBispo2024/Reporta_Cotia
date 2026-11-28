import axios from "axios";
import * as SecureStore from "expo-secure-store";

const api = axios.create({
  baseURL:
    process.env.EXPO_PUBLIC_API_URL ||
    "https://reporta-cotia.onrender.com",
  timeout: 15000,
});

api.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync("authToken");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export function getApiErrorMessage(error: unknown): string {
  if (axios.isAxiosError<{ message?: string }>(error)) {
    return (
      error.response?.data?.message ||
      error.message ||
      "Não foi possível conectar à API. Verifique sua conexão e tente novamente."
    );
  }
  return error instanceof Error
    ? error.message
    : "Ocorreu um erro inesperado.";
}

export default api;
