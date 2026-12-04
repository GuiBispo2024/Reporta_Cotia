const images = require('../../storage/images');
const { diagnose } = require('../../scripts/diagnoseImages');
afterEach(() => jest.restoreAllMocks());
test('default diagnostic validates configuration without storage or database access', async () => {
  jest.spyOn(images, 'provider').mockReturnValue('azure');
  jest.spyOn(images, 'azureConfiguration').mockReturnValue({ endpoint: 'https://synthetic.blob.core.windows.net', container: 'images' });
  const client = jest.spyOn(images, 'validateConfiguration');
  expect(await diagnose()).toMatchObject({ remoteReadPerformed: false, modifiedStorage: false, databaseAccessed: false });
  expect(client).not.toHaveBeenCalled();
});
test('explicit remote diagnostic reads container properties only and rejects public access', async () => {
  jest.spyOn(images, 'provider').mockReturnValue('azure');
  jest.spyOn(images, 'azureConfiguration').mockReturnValue({ endpoint: 'https://synthetic.blob.core.windows.net', container: 'images' });
  const getProperties = jest.fn().mockResolvedValue({});
  jest.spyOn(images, 'validateConfiguration').mockReturnValue({ getProperties });
  expect((await diagnose({ remoteRead: true })).privateContainer).toBe(true);
  getProperties.mockResolvedValue({ blobPublicAccess: 'container' });
  await expect(diagnose({ remoteRead: true })).rejects.toThrow('public');
});
