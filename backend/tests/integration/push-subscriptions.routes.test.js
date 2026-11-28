const request = require('supertest');
const app = require('../../app');
const { sequelize, Denuncia, PushSubscription } = require('../../models/rel');
const seedAccessControl = require('../../seed/accessControl.seed');
const DenunciaService = require('../../services/DenunciaService');

describe('Push subscription routes and report notifications', () => {
  let token;
  let otherToken;
  let userId;
  let otherUserId;
  const pushToken = 'ExponentPushToken[test-device-token]';

  beforeAll(async () => {
    await sequelize.sync({ force: true });
    await seedAccessControl();

    const user = await request(app).post('/users').send({
      username: 'pushcitizen',
      email: 'pushcitizen@example.com',
      password: '123456'
    });
    const login = await request(app).post('/users/login').send({
      email: 'pushcitizen@example.com',
      password: '123456'
    });
    token = login.body.token;
    userId = login.body.user.id;

    const otherLogin = await request(app).post('/users').send({
      username: 'otherpushcitizen',
      email: 'otherpushcitizen@example.com',
      password: '123456'
    });
    const otherSession = await request(app).post('/users/login').send({
      email: otherLogin.body.user.email,
      password: '123456'
    });
    otherToken = otherSession.body.token;
    otherUserId = otherSession.body.user.id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await sequelize.close();
  });

  test('registra dispositivos, protege preferências por conta e envia deep-link ao autor', async () => {
    const registration = await request(app)
      .put('/users/push-subscriptions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        token: pushToken,
        platform: 'android',
        preferences: {
          reportUpdates: true,
          communityUpdates: false,
          announcements: true
        }
      });

    expect(registration.status).toBe(200);
    expect(registration.body).toEqual({ registered: true });
    expect(await PushSubscription.count({ where: { userId } })).toBe(1);

    const deniedUpdate = await request(app)
      .patch('/users/push-subscriptions/preferences')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({
        token: pushToken,
        preferences: {
          reportUpdates: false,
          communityUpdates: false,
          announcements: false
        }
      });
    expect(deniedUpdate.status).toBe(404);
    expect(await PushSubscription.count({ where: { userId: otherUserId } })).toBe(0);

    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ status: 'ok', id: 'ticket-1' }] })
    });
    const report = await Denuncia.create({
      titulo: 'Buraco na rua',
      descricao: 'Relato de teste',
      localizacao: 'Rua de teste',
      userId
    });

    const moderation = await DenunciaService.moderar(report.id, 'aprovada');
    expect(moderation.pushNotification).toMatchObject({ status: 'sent', delivered: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
    const message = JSON.parse(fetch.mock.calls[0][1].body)[0];
    expect(message.to).toBe(pushToken);
    expect(message.data).toMatchObject({
      type: 'report_update',
      reportId: String(report.id),
      status: 'aprovada'
    });

    const updatedPreferences = await request(app)
      .patch('/users/push-subscriptions/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({
        token: pushToken,
        preferences: {
          reportUpdates: false,
          communityUpdates: false,
          announcements: true
        }
      });
    expect(updatedPreferences.status).toBe(200);

    const secondReport = await Denuncia.create({
      titulo: 'Iluminação apagada',
      descricao: 'Relato de teste',
      localizacao: 'Outra rua de teste',
      userId
    });
    const secondModeration = await DenunciaService.moderar(secondReport.id, 'aprovada');
    expect(secondModeration.pushNotification).toEqual({
      status: 'skipped',
      reason: 'no_enabled_devices'
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('valida o token e permite apenas ao dono remover a inscrição', async () => {
    const invalid = await request(app)
      .put('/users/push-subscriptions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        token: 'not-an-expo-token',
        platform: 'android',
        preferences: {
          reportUpdates: true,
          communityUpdates: true,
          announcements: true
        }
      });
    expect(invalid.status).toBe(400);

    await request(app)
      .put('/users/push-subscriptions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        token: pushToken,
        platform: 'android',
        preferences: {
          reportUpdates: true,
          communityUpdates: true,
          announcements: true
        }
      });

    const otherRemoval = await request(app)
      .delete('/users/push-subscriptions')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ token: pushToken });
    expect(otherRemoval.status).toBe(200);
    expect(otherRemoval.body).toEqual({ removed: false });
    expect(await PushSubscription.count({ where: { userId } })).toBe(1);

    const removal = await request(app)
      .delete('/users/push-subscriptions')
      .set('Authorization', `Bearer ${token}`)
      .send({ token: pushToken });
    expect(removal.status).toBe(200);
    expect(removal.body).toEqual({ removed: true });
    expect(await PushSubscription.count({ where: { userId } })).toBe(0);
  });
});
