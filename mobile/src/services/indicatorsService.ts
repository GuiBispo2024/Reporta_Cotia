import api from "@/services/api";
import type { PublicIndicators } from "@/types/analytics";

export async function getPublicIndicators(): Promise<PublicIndicators> {
  const response = await api.get<PublicIndicators>("/boards/public/indicators");
  return response.data;
}
