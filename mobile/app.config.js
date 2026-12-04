const { loadEnvironment } = require('./config/environment.cjs');
const { validateAndroidFirebase } = require('./config/androidPush.cjs');

module.exports = () => {
  const environment = loadEnvironment();
  const isDevelopment = environment.appEnv === 'development';
  const suffix = environment.appEnv === 'production' ? '' : `.${environment.appEnv}`;
  const androidPackage = `br.com.reportacotia.app${suffix}`;
  validateAndroidFirebase(process.env.GOOGLE_SERVICES_JSON, androidPackage, {
    required: process.env.EAS_BUILD === 'true' && process.env.EAS_BUILD_PLATFORM === 'android' && !isDevelopment,
  });
  return {
    name: `Reporta Cotia${suffix ? ` (${environment.appEnv})` : ''}`,
    slug: 'reporta-cotia-mobile',
    version: '0.1.0',
    icon: './assets/icon.png',
    orientation: 'portrait',
    userInterfaceStyle: 'light',
    platforms: ['android', 'ios'],
    scheme: `reportacotia${suffix.replace('.', '-')}`,
    ios: {
      bundleIdentifier: `br.com.reportacotia.app${suffix}`,
      supportsTablet: true,
      infoPlist: {
        NSAppTransportSecurity: isDevelopment
          ? { NSAllowsLocalNetworking: true, NSAllowsArbitraryLoads: true }
          : { NSAllowsArbitraryLoads: false },
        ...(isDevelopment ? { NSLocalNetworkUsageDescription: 'Conectar à API local de desenvolvimento do Reporta Cotia.' } : {}),
        ITSAppUsesNonExemptEncryption: false,
      },
    },
    android: {
      package: androidPackage,
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon.png',
        backgroundColor: '#e6b84a',
      },
      ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
    },
    plugins: [['expo-notifications', { defaultChannel: 'reports' }], ['expo-dev-client', { launchMode: 'launcher' }], 'expo-status-bar', 'expo-secure-store', ['expo-image-picker', {
      photosPermission: 'Selecionar fotos para anexar à denúncia.', cameraPermission: 'Fotografar problemas urbanos para a denúncia.', microphonePermission: false,
    }], ['expo-location', { locationWhenInUsePermission: 'Usar sua localização para indicar onde está o problema urbano.' }], ['expo-build-properties', { android: { usesCleartextTraffic: isDevelopment } }]],
    extra: { ...environment, eas: { projectId: process.env.EXPO_PROJECT_ID || 'bc1021f7-4e1a-4cfe-90d7-9b2a97e1bb90' }, publicWebUrl: process.env.PUBLIC_WEB_URL || '' },
  };
};
