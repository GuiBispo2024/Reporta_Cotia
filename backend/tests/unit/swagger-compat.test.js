const request = require('supertest');
const { swaggerSpec } = require('../../utils/swagger');
const app = require('../../app');
test('Swagger still discovers controller annotations and serves the documentation with the scoped glob override', async () => {
  expect(swaggerSpec.openapi).toBe('3.0.0');
  expect(Object.keys(swaggerSpec.paths)).toHaveLength(50);
  expect(swaggerSpec.paths['/denuncia'].post).toBeDefined();
  expect(swaggerSpec.components.securitySchemes.bearerAuth).toBeDefined();
  const response = await request(app).get('/api-docs/');
  expect(response.status).toBe(200);
  expect(response.text).toContain('swagger-ui');
});
