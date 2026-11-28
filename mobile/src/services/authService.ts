import * as SecureStore from "expo-secure-store";
import api from "@/services/api";
import { unregisterPushSubscription } from "@/services/notificationsService";

type LoginResponse = {
  token: string;
};

export async function signIn(email: string, password: string): Promise<void> {
  const response = await api.post<LoginResponse>("/users/login", {
    email,
    password,
  });
  await SecureStore.setItemAsync("authToken", response.data.token);
}

export async function signOut(): Promise<void> {
  await unregisterPushSubscription();
  await SecureStore.deleteItemAsync("authToken");
}
