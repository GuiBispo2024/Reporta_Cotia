const { Op } = require('sequelize');
const { sequelize, PushPreference, PushDevice, PushRevocation, NotificationEvent, NotificationDelivery, Denuncia, User } = require('../models/rel');
const AppError = require('../utils/AppError');
const templates = require('../notifications/templates');
const lifecycle = require('../notifications/deviceLifecycle');
const { createHash } = require('crypto');
const revocationHash = key => createHash('sha256').update(key).digest('hex');
const validKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
async function capability(keyHash, installationId, transaction) {
  await PushRevocation.findOrCreate({ where: { keyHash }, defaults: { installationId, expiresAt: new Date(Date.now() + 48 * 3600000) }, transaction });
  const state = await PushRevocation.findByPk(keyHash, { transaction, lock: transaction.LOCK.UPDATE });
  if (state.installationId !== installationId) throw new AppError('Autorização inválida.', 409, 'PUSH_GRANT_CHANGED');
  return state;
}
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
function validateId(id) { if (typeof id !== 'string' || !UUID.test(id)) throw new AppError('Identificador inválido.', 400, 'VALIDATION_ERROR'); }
function fields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) throw new AppError('Parâmetros inválidos.', 400, 'VALIDATION_ERROR');
}
async function cancel(deviceId, transaction) {
  await NotificationDelivery.update({ status: 'canceled', leaseId: null, leaseUntil: null, lastError: 'DEVICE_DISABLED' }, {
    where: { pushDeviceId: deviceId, status: { [Op.in]: ['pending', 'claimed'] } }, transaction
  });
}
const safeDevice = device => ({ id: device.id, platform: device.platform, enabled: device.enabled, version: device.version, lastSeenAt: device.lastSeenAt });
class NotificationService {
  static async register(userId, sessionId, body, expectedVersion) {
    fields(body, ['installationId', 'expoPushToken', 'platform', 'consent', 'revocationKey', 'expectedPreferenceVersion']); validateId(body.installationId);
    if (body.expectedPreferenceVersion !== undefined && (!Number.isSafeInteger(body.expectedPreferenceVersion) || body.expectedPreferenceVersion < 0)) throw new AppError('Preferência inválida.', 400, 'VALIDATION_ERROR');
    if (body.revocationKey !== undefined && !validKey(body.revocationKey)) throw new AppError('Registro inválido.', 400, 'VALIDATION_ERROR');
    if (expectedVersion !== undefined && !/^\d+$/.test(String(expectedVersion))) throw new AppError('Versão inválida.', 400, 'VALIDATION_ERROR');
    if (typeof body.expoPushToken !== 'string' || !/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/.test(body.expoPushToken)
      || !['android', 'ios'].includes(body.platform) || typeof body.consent !== 'boolean') throw new AppError('Registro de notificações inválido.', 400, 'VALIDATION_ERROR');
    return sequelize.transaction(async transaction => {
      // Serialize with preference changes and outbox fanout for this account.
      const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
      const session = await lifecycle.sessionFor({ sessionId }, transaction);
      if (!lifecycle.sessionActive(session, user) || +new Date(session.lastActivityAt) + 15 * 60000 <= Date.now()) throw new AppError('Sessão encerrada. Entre novamente.', 401, 'SESSION_REVOKED');
      const keyHash = body.revocationKey && revocationHash(body.revocationKey);
      if (keyHash && (await capability(keyHash, body.installationId, transaction)).revokedAt) throw new AppError('Autorização revogada. Ative novamente.', 409, 'PUSH_GRANT_CHANGED');
      const [preference, preferenceCreated] = await PushPreference.findOrCreate({ where: { userId }, defaults: { enabled: false }, transaction });
      if (body.expectedPreferenceVersion !== undefined && body.expectedPreferenceVersion !== (preferenceCreated ? 0 : preference.version)) throw new AppError('As preferências mudaram. Confira e ative novamente.', 409, 'PUSH_PREFERENCE_CHANGED');
      let existing = await PushDevice.findOne({ where: { installationId: body.installationId }, transaction, lock: transaction.LOCK.UPDATE });
      const disabledTransfer = existing && existing.userId !== userId && !existing.enabled && Number(expectedVersion) === 0;
      if (expectedVersion !== undefined && !disabledTransfer && Number(expectedVersion) !== (existing?.version || 0)) throw new AppError('Registro alterado. Tente novamente.', 409, 'PUSH_REGISTRATION_CONFLICT');
      const tokenOwner = await PushDevice.findOne({ where: { expoPushToken: body.expoPushToken }, transaction });
      if (tokenOwner && tokenOwner.id !== existing?.id) {
        if (!existing && tokenOwner.userId === userId && body.consent) existing = tokenOwner; // Reinstall, explicit consent, same authenticated account.
        else throw new AppError('Token já vinculado a outra instalação.', 409, 'PUSH_TOKEN_IN_USE');
      }
      const transferred = existing && existing.userId !== userId;
      // Never lock the old session after locking its device: logout locks in the
      // opposite order (session, device). The current session is already locked.
      const previousSession = existing && !transferred && (existing.sessionId === sessionId ? session : await lifecycle.sessionFor(existing, transaction, false));
      if (existing?.revocationKeyHash && !transferred && !body.consent && keyHash !== existing.revocationKeyHash) throw new AppError('Ative as notificações novamente.', 409, 'PUSH_GRANT_CHANGED');
      const persistent = !!keyHash && (body.consent || (!transferred && !!existing?.grantedAt));
      const enabled = body.consent || (!!existing?.enabled && !transferred && preference.enabled && lifecycle.eligible(existing, user, previousSession));
      if (body.consent && !preference.enabled) await preference.update({ enabled: true, version: preference.version + 1 }, { transaction });
      if (existing && (transferred || existing.sessionId !== sessionId || existing.expoPushToken !== body.expoPushToken || !enabled)) await cancel(existing.id, transaction);
      // Every acknowledged registration owns a new generation: a late cleanup from
      // an earlier request must never remove a newer identical registration.
      const version = existing ? existing.version + 1 : 1;
      if (existing && enabled && !transferred && existing.sessionId === sessionId && existing.expoPushToken === body.expoPushToken) {
        await NotificationDelivery.update({ deviceVersion: version }, { where: { pushDeviceId: existing.id, deviceVersion: existing.version, status: 'pending' }, transaction });
      }
      const values = { userId, sessionId, installationId: body.installationId, authorizationSessionId: sessionId,
        pushTokenVersion: persistent ? user.tokenVersion : null,
        grantedAt: persistent ? (body.consent ? new Date() : existing.grantedAt) : null,
        revocationKeyHash: persistent ? keyHash : null,
        expoPushToken: body.expoPushToken, platform: body.platform, enabled,
        lastSeenAt: new Date(), version };
      const device = existing ? await existing.update(values, { transaction }) : await PushDevice.create({ ...values, installationId: body.installationId }, { transaction });
      return safeDevice(device);
    }).catch(error => {
      if (error.name === 'SequelizeUniqueConstraintError') throw new AppError('Registro concorrente de instalação. Tente novamente.', 409, 'PUSH_REGISTRATION_CONFLICT');
      throw error;
    });
  }
  // This capability can only withdraw delivery authorization. It is not an API
  // credential and grants no reads, opt-in, account transfer or session refresh.
  static async revokeInstallation(body) {
    fields(body, ['installationId', 'revocationKey', 'version']); validateId(body.installationId);
    if (!validKey(body.revocationKey) || (body.version !== undefined && (!Number.isSafeInteger(body.version) || body.version < 1))) throw new AppError('Revogação inválida.', 400, 'VALIDATION_ERROR');
    await sequelize.transaction(async transaction => {
      const keyHash = revocationHash(body.revocationKey);
      const state = await capability(keyHash, body.installationId, transaction);
      const where = { installationId: body.installationId, revocationKeyHash: keyHash, ...(body.version === undefined ? {} : { version: body.version }) };
      if (body.version === undefined || await PushDevice.findOne({ where, transaction, lock: transaction.LOCK.UPDATE })) {
        await state.update({ revokedAt: new Date(), expiresAt: new Date(Date.now() + 48 * 3600000) }, { transaction });
        await lifecycle.disable(where, transaction, 'CONSENT_REVOKED');
      }
    });
  }
  static async preferences(userId) {
    const preference = await PushPreference.findByPk(userId);
    const devices = await PushDevice.findAll({ where: { userId }, order: [['createdAt', 'ASC']] });
    return { enabled: !!preference?.enabled, version: preference?.version || 0, devices: devices.map(safeDevice) };
  }
  static async installation(userId, id) {
    validateId(id);
    const device = await PushDevice.findOne({ where: { userId, installationId: id } });
    return device ? safeDevice(device) : null;
  }
  static async setPreferences(userId, body) {
    fields(body, ['enabled']);
    if (typeof body.enabled !== 'boolean') throw new AppError('Informe enabled booleano.', 400, 'VALIDATION_ERROR');
    await sequelize.transaction(async transaction => {
      await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
      const [preference] = await PushPreference.findOrCreate({ where: { userId }, defaults: { enabled: false }, transaction });
      await preference.update({ enabled: body.enabled, version: preference.version + 1 }, { transaction });
      if (!body.enabled) {
        const devices = await PushDevice.findAll({ where: { userId }, transaction });
        for (const device of devices) { await cancel(device.id, transaction); await device.update({ enabled: false, version: device.version + 1 }, { transaction }); }
      }
    });
    return this.preferences(userId);
  }
  static async removeDevice(userId, id, expectedVersion) {
    validateId(id);
    if (expectedVersion !== undefined && (!/^\d+$/.test(String(expectedVersion)) || !Number.isSafeInteger(Number(expectedVersion)) || Number(expectedVersion) < 1)) throw new AppError('Versão inválida.', 400, 'VALIDATION_ERROR');
    await sequelize.transaction(async transaction => {
      const device = await PushDevice.findOne({ where: { id, userId, ...(expectedVersion !== undefined ? { version: Number(expectedVersion) } : {}) }, transaction, lock: transaction.LOCK.UPDATE });
      if (!device) return; // Idempotent; reveals nothing about another account.
      await cancel(id, transaction);
      if (device.enabled) await device.update({ enabled: false, version: device.version + 1 }, { transaction });
    });
  }
  static async record(report, type, historyId, transaction) {
    if (!report.userId || !templates[type]) return;
    if (!await User.findByPk(report.userId, { transaction, lock: transaction.LOCK.UPDATE })) return;
    const defaults = { userId: report.userId, denunciaId: report.id, eventType: type };
    const [event, created] = historyId
      ? await NotificationEvent.findOrCreate({ where: { historyId }, defaults, transaction })
      : [await NotificationEvent.create(defaults, { transaction }), true];
    if (!created) return event;
    const preference = await PushPreference.findByPk(report.userId, { transaction });
    if (!preference?.enabled) return event;
    const devices = await PushDevice.findAll({ where: { userId: report.userId, enabled: true }, transaction });
    const user = await User.findByPk(report.userId, { transaction });
    const targets = [];
    for (const device of devices) {
      if (lifecycle.eligible(device, user, device.sessionId ? await lifecycle.sessionFor(device, transaction) : null)) targets.push(device);
      else await lifecycle.disable({ id: device.id, version: device.version }, transaction);
    }
    await NotificationDelivery.bulkCreate(targets.map(device => ({ notificationEventId: event.id, pushDeviceId: device.id, deviceVersion: device.version, nextAttemptAt: new Date() })), { transaction });
    return event;
  }
  static async resolve(userId, id) {
    validateId(id);
    const event = await NotificationEvent.findOne({ where: { id, userId } });
    const report = event && await Denuncia.findByPk(event.denunciaId);
    if (!event || !report || report.userId !== userId) throw new AppError('Notificação indisponível para esta conta ou denúncia removida.', 404, 'NOTIFICATION_NOT_FOUND');
    return { eventId: event.id, denunciaId: report.id };
  }
}
module.exports = NotificationService;
