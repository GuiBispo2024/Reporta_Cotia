export type NotificationPreferences = {
  reportUpdates: boolean;
  communityUpdates: boolean;
  announcements: boolean;
};

export type ReportNotificationData = {
  type?: "report_update" | "community_update" | "announcement";
  id?: string | number;
  reportId?: string | number;
  denunciaId?: string | number;
  screen?: "indicators" | "notification-settings";
  url?: string;
};
