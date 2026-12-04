require('dotenv').config({ path: process.env.NODE_ENV === 'test' ? '.env.test' : '.env', quiet: true });
const images = require('../storage/images');
async function diagnose({ remoteRead = false } = {}) {
  const provider = images.provider();
  const result = { component: 'image-storage-diagnostic', provider, remoteReadPerformed: false, modifiedStorage: false, databaseAccessed: false };
  if (provider === 'azure') {
    const config = images.azureConfiguration();
    result.endpoint = config.endpoint; result.container = config.container;
    if (remoteRead) {
      const properties = await images.validateConfiguration().getProperties();
      result.remoteReadPerformed = true; result.privateContainer = !properties.blobPublicAccess;
      if (!result.privateContainer) throw new Error('Container is public');
    }
  }
  return result;
}
if (require.main === module) diagnose({ remoteRead: process.argv.includes('--remote-read') })
  .then(report => console.log(JSON.stringify(report, null, 2)))
  .catch(() => { console.error(JSON.stringify({ component: 'image-storage-diagnostic', errorCode: 'CONFIGURATION_OR_ACCESS_FAILED' })); process.exitCode = 1; });
module.exports = { diagnose };
