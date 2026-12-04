const request = require('supertest')
const app = require('../../app')

describe('Política CORS', () => {
  test('production rejects an unlisted localhost origin and preserves credentialed CORS for the configured web origin', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const denied = await request(app).options('/users/login').set('Origin', 'http://localhost:45678').set('Access-Control-Request-Method', 'POST');
      expect(denied.status).toBe(403);
      expect(denied.headers['access-control-allow-origin']).toBeUndefined();
      const configured = (process.env.CORS_ORIGINS || process.env.CORS_ORIGIN || 'http://localhost:3000').split(',').map(value => value.trim()).find(value => value && value !== '*');
      if (configured) {
        const allowed = await request(app).options('/users/login').set('Origin', configured).set('Access-Control-Request-Method', 'POST');
        expect(allowed.status).toBe(204);
        expect(allowed.headers['access-control-allow-origin']).toBe(configured);
        expect(allowed.headers['access-control-allow-credentials']).toBe('true');
      }
    } finally { process.env.NODE_ENV = previous; }
  });
  test.each([
    'http://localhost:3000',
    'http://localhost:3001',
    'http://127.0.0.1:3000'
  ])('permite a origem local de desenvolvimento %s', async origin => {
    const response = await request(app)
      .options('/users/login')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST')

    expect(response.status).toBe(204)
    expect(response.headers['access-control-allow-origin']).toBe(origin)
    expect(response.headers['access-control-expose-headers']).toContain('Content-Disposition')
  })

  test('retorna 403 para uma origem não autorizada', async () => {
    const response = await request(app)
      .options('/users/login')
      .set('Origin', 'https://origem-nao-autorizada.example')
      .set('Access-Control-Request-Method', 'POST')

    expect(response.status).toBe(403)
    expect(response.body).toEqual({
      message: 'Esta origem não está autorizada a acessar a API.',
      code: 'CORS_ORIGIN_DENIED'
    })
  })
})
