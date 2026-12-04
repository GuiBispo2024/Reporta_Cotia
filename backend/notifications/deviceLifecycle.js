const { Op } = require('sequelize');
const { PushDevice, NotificationDelivery, AuthSession } = require('../models/rel');

function sessionActive(session, user, now = Date.now()) {
  return !!session && !!user && !session.revokedAt && Number(session.userId) === Number(user.id)
    && Number(session.tokenVersion) === Number(user.tokenVersion)
    && +new Date(session.expiresAt) > now;
}
function eligible(device, user, session, now = Date.now()) {
  if (!device?.enabled || !user || Number(device.userId) !== Number(user.id)) return false;
  if (device.grantedAt && device.revocationKeyHash && device.pushTokenVersion !== null) {
    return Number(device.pushTokenVersion) === Number(user.tokenVersion)
      && (!session || (!session.revokedAt && Number(session.userId) === Number(user.id)
        && Number(session.tokenVersion) === Number(user.tokenVersion)));
  }
  // Older APKs keep their original temporal semantics; never silently upgrade.
  return sessionActive(session, user, now);
}
async function disable(where, transaction, reason = 'SESSION_INACTIVE') {
  const devices = await PushDevice.findAll({ where: { ...where, enabled: true }, transaction, lock: transaction?.LOCK.UPDATE });
  for (const device of devices) {
    const [changed] = await PushDevice.update({ enabled: false, version: device.version + 1 }, {
      where: { id: device.id, version: device.version, enabled: true }, transaction
    });
    if (changed) await NotificationDelivery.update({ status: 'canceled', leaseId: null, leaseUntil: null, lastError: reason }, {
      where: { pushDeviceId: device.id, deviceVersion: { [Op.lte]: device.version }, status: { [Op.in]: ['pending', 'claimed'] } }, transaction
    });
  }
}
async function sessionFor(device, transaction, lock = true) {
  return AuthSession.findByPk(device.sessionId, { transaction, lock: lock ? transaction?.LOCK.UPDATE : undefined });
}
module.exports = { eligible, sessionActive, disable, sessionFor };
