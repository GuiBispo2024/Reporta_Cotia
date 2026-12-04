const request = require('supertest');
const { swaggerSpec } = require('../../utils/swagger');
const app = require('../../app');
test('Swagger still discovers controller annotations and serves the documentation with the scoped glob override', async () => {
  expect(swaggerSpec.openapi).toBe('3.0.0');
  expect(Object.keys(swaggerSpec.paths)).toEqual(expect.arrayContaining(['/users/login', '/denuncia', '/notifications/preferences', '/notifications/revoke', '/notifications/installations/{id}']));
  expect(swaggerSpec.paths['/denuncia'].post).toBeDefined();
  expect(swaggerSpec.components.securitySchemes.bearerAuth).toBeDefined();
  const response = await request(app).get('/api-docs/');
  expect(response.status).toBe(200);
  expect(response.text).toContain('swagger-ui');
});

test.each([
  ['development', undefined, 'http://localhost:8081/api-docs/'],
  ['development', 'https://production.example.com/', 'http://localhost:9090/api-docs/'],
  ['production', undefined, 'https://api.example.com/api-docs/'],
  ['production', 'http://localhost:8081', 'https://api.example.com/api-docs/']
])('%s Swagger uses the served origin regardless of PUBLIC_API_URL=%s', (environment, publicUrl, documentUrl) => {
  const previous = { node: process.env.NODE_ENV, public: process.env.PUBLIC_API_URL };
  try {
    process.env.NODE_ENV = environment;
    if (publicUrl === undefined) delete process.env.PUBLIC_API_URL; else process.env.PUBLIC_API_URL = publicUrl;
    let spec;
    jest.isolateModules(() => { spec = require('../../utils/swagger').swaggerSpec; });
    expect(spec.servers.map(server => server.url)).toEqual(['/']);
    const base = new URL(spec.servers[0].url, documentUrl);
    const login = new URL(`${base.pathname.replace(/\/$/, '')}/users/login`, base.origin);
    expect(login.href).toBe(`${new URL(documentUrl).origin}/users/login`);
    expect(login.pathname).not.toContain('//');
    expect(spec.paths['/users/login'].post).toBeDefined();
    expect(JSON.stringify(spec)).not.toMatch(/localhost|127\.0\.0\.1|:8081/);
    for (const item of Object.values(spec.paths)) {
      expect(item.servers).toBeUndefined();
      for (const operation of Object.values(item)) if (operation && typeof operation === 'object') expect(operation.servers).toBeUndefined();
    }
  } finally {
    process.env.NODE_ENV = previous.node;
    if (previous.public === undefined) delete process.env.PUBLIC_API_URL; else process.env.PUBLIC_API_URL = previous.public;
  }
});

test('same-origin server preserves Bearer authentication and multipart upload declarations', () => {
  expect(swaggerSpec.components.securitySchemes.bearerAuth).toEqual({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' });
  const report = swaggerSpec.paths['/denuncia'].post;
  expect(report.security).toContainEqual({ bearerAuth: [] });
  expect(report.requestBody.content['multipart/form-data'].schema.properties.imagens).toMatchObject({ type: 'array', items: { type: 'string', format: 'binary' } });
});

test('Swagger UI receives the same-origin server in its generated bootstrap', async () => {
  const response = await request(app).get('/api-docs/swagger-ui-init.js');
  expect(response.status).toBe(200);
  expect(response.text).toMatch(/"url":\s*"\/"/);
  expect(response.text).not.toContain('http://localhost:8081');
});
