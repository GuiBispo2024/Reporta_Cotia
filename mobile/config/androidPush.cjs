const fs = require('node:fs');
function validateAndroidFirebase(file, androidPackage, { required = false } = {}) {
  if (!file) {
    if (required) throw new Error('GOOGLE_SERVICES_JSON é obrigatório no build Android remoto. Configure a variável do tipo arquivo no ambiente EAS selecionado.');
    return;
  }
  let config;
  try { config = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error('GOOGLE_SERVICES_JSON deve apontar para um google-services.json legível neste ambiente de build.'); }
  if (config.type === 'service_account' || config.private_key) throw new Error('GOOGLE_SERVICES_JSON recebeu uma credencial privada. Use somente a configuração do cliente Android; a conta de serviço FCM v1 pertence ao EAS.');
  if (!config.project_info?.project_number || !config.project_info?.project_id
    || !config.client?.some(client => client.client_info?.android_client_info?.package_name === androidPackage)) throw new Error(`google-services.json não corresponde ao package Android ${androidPackage}.`);
}
module.exports = { validateAndroidFirebase };
