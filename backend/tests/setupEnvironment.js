// Runs before application imports. Never inherit a production execution mode or storage.
process.env.NODE_ENV = 'test';
process.env.IMAGE_STORAGE_PROVIDER = 'local';
process.env.AZURE_QUEUE_ENABLED = 'false';
process.env.PUSH_DELIVERY_ENABLED = 'false';
