module.exports = ({ config }) => {
  const variant = process.env.APP_VARIANT || "production";
  const isPreview = variant === "preview" || variant === "staging";
  const apiUrl = process.env.EXPO_PUBLIC_API_URL
    || (isPreview ? undefined : "https://reporta-cotia.onrender.com");
  const projectId = process.env.EAS_PROJECT_ID || config.extra?.eas?.projectId;
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  if (!apiUrl || !/^https:\/\/[^/]+/i.test(apiUrl)) {
    throw new Error("Defina EXPO_PUBLIC_API_URL para o ambiente mobile selecionado.");
  }

  return {
    ...config,
    name: isPreview ? "Reporta Cotia (Homologação)" : config.name,
    ios: {
      ...config.ios,
      bundleIdentifier: isPreview ? "br.com.reportacotia.app.staging" : "br.com.reportacotia.app"
    },
    android: {
      ...config.android,
      package: isPreview ? "br.com.reportacotia.app.staging" : "br.com.reportacotia.app",
      ...(googleServicesFile ? { googleServicesFile } : {})
    },
    extra: {
      ...config.extra,
      apiUrl,
      eas: {
        ...config.extra?.eas,
        ...(projectId && !String(projectId).includes("$" + "{") ? { projectId } : {})
      }
    },
  };
};
