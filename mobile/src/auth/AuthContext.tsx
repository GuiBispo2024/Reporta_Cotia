import * as SecureStore from "expo-secure-store";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import * as authService from "@/services/authService";

type AuthContextValue = {
  token: string | null;
  isLoading: boolean;
  storageError: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: React.PropsWithChildren) {
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);

  useEffect(() => {
    SecureStore.getItemAsync("authToken")
      .then(setToken)
      .catch((error: unknown) => {
        setStorageError(
          error instanceof Error
            ? error.message
            : "Não foi possível acessar o armazenamento seguro.",
        );
      })
      .finally(() => setIsLoading(false));
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    await authService.signIn(email, password);
    setToken(await SecureStore.getItemAsync("authToken"));
  }, []);

  const signOut = useCallback(async () => {
    await authService.signOut();
    setToken(null);
  }, []);

  const value = useMemo(
    () => ({ token, isLoading, storageError, signIn, signOut }),
    [token, isLoading, storageError, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth precisa estar dentro de AuthProvider.");
  return context;
}
