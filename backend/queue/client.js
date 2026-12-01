const { enabled } = require('./events');
function client() {
  if (!enabled()) return null;
  if (process.env.NODE_ENV === 'test') throw new Error('AZURE_QUEUE_TEST_NETWORK_DISABLED');
  const endpoint = process.env.AZURE_STORAGE_QUEUE_ENDPOINT;
  const name = process.env.AZURE_DENUNCIA_QUEUE || 'denuncia-processing';
  if (!/^https:\/\/[a-z0-9]+\.queue\.core\.windows\.net\/?$/.test(endpoint || '') ||
      !/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(name) || name.includes('--')) throw new Error('Invalid Azure queue configuration');
  const { QueueServiceClient } = require('@azure/storage-queue');
  const { DefaultAzureCredential } = require('@azure/identity');
  return new QueueServiceClient(endpoint, new DefaultAzureCredential(), {
    retryOptions: { maxTries: 3, tryTimeoutInMs: 15000 }
  }).getQueueClient(name);
}
module.exports = { client };
