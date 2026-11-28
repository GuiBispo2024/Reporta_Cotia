export type IndicatorBreakdownItem = {
  label: string;
  total: number;
};

export type PublicIndicators = {
  scope: "public";
  generatedAt: string;
  lastUpdatedAt: string | null;
  dataAsOf: string | null;
  status: "ready" | "not_processed";
  summary: {
    total: number;
    aberta: number;
    em_andamento: number;
    resolvida: number;
    approved: number;
    resolutionRate: number;
  };
  breakdown: {
    categories: IndicatorBreakdownItem[];
    neighborhoods: IndicatorBreakdownItem[];
    sectors: IndicatorBreakdownItem[];
  };
  trend: Array<{
    period: string;
    total: number;
  }>;
};
