const { Op } = require('sequelize');
const { PushSubscription } = require('../models/rel');
const AppError = require('../utils/AppError');

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const PREFERENCE_KEYS = ['reportUpdates', 'communityUpdates', 'announcements'];
const DEFAULT_PREFERENCES = Object.freeze({
  reportUpdates: true,
  communityUpdates: true,
  announcements: true
});

function validateToken(token) {
  if (
    typeof token !== 'string'
    || token.length > 512
    || !/^(?:Expo|Exponent)PushToken\[[A-Za-z0-9+/_=-]+\]$/.test(token)
  ) {
    throw new AppError('Informe um token Expo Push válido.', 400, 'VALIDATION_ERROR');
  }
  return token;
}

function validatePreferences(preferences, partial = false) {
  if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
    throw new AppError('Informe preferências de notificação válidas.', 400, 'VALIDATION_ERROR');
  }

  const entries = Object.entries(preferences);
  if (entries.some(([key]) => !PREFERENCE_KEYS.includes(key))) {
    throw new AppError('A lista de preferências contém uma categoria inválida.', 400, 'VALIDATION_ERROR');
  }
  if (entries.some(([, value]) => typeof value !== 'boolean')) {
    throw new AppError('As preferências de notificação devem ser booleanas.', 400, 'VALIDATION_ERROR');
  }
  if (partial && entries.length === 0) {
    throw new AppError('Informe ao menos uma preferência para atualizar.', 400, 'VALIDATION_ERROR');
  }
  if (!partial && PREFERENCE_KEYS.some(key => typeof preferences[key] !== 'boolean')) {
    throw new AppError('Informe todas as preferências de notificação.', 400, 'VALIDATION_ERROR');
  }

  return partial
    ? preferences
    : Object.fromEntries(PREFERENCE_KEYS.map(key => [key, preferences[key]]));
}

function statusLabel(status) {
  return ({
    aprovada: 'aprovada',
    rejeitada: 'rejeitada',
    aberta: 'reaberta',
    em_andamento: 'em andamento',
    resolvida: 'resolvida'
  })[status] || 'atualizada';
}

class PushNotificationService {
  static async register(userId, input = {}) {
    const token = validateToken(input.token);
    if (!['android', 'ios'].includes(input.platform)) {
      throw new AppError('Informe uma plataforma mobile válida.', 400, 'VALIDATION_ERROR');
    }
    const preferences = input.preferences === undefined
      ? DEFAULT_PREFERENCES
      : validatePreferences(input.preferences);
    const subscription = await PushSubscription.findOne({ where: { token } });
    if (subscription) {
      await subscription.update({ userId, platform: input.platform, preferences });
    } else {
      await PushSubscription.create({ userId, token, platform: input.platform, preferences });
    }
    return { registered: true };
  }

  static async updatePreferences(userId, input = {}) {
    const token = validateToken(input.token);
    const preferences = validatePreferences(input.preferences);
    const subscription = await PushSubscription.findOne({ where: { userId, token } });
    if (!subscription) {
      throw new AppError('Este dispositivo não está registrado para a conta.', 404, 'PUSH_SUBSCRIPTION_NOT_FOUND');
    }
    await subscription.update({ preferences });
    return { updated: true };
  }

  static async remove(userId, input = {}) {
    const token = validateToken(input.token);
    const removed = await PushSubscription.destroy({ where: { userId, token } });
    return { removed: removed > 0 };
  }

  static async notifyReportUpdate(report, status) {
    try {
      const subscriptions = await PushSubscription.findAll({
        where: { userId: report.userId },
        order: [['createdAt', 'DESC']],
        limit: 10
      });
      const recipients = subscriptions.filter(subscription => subscription.preferences?.reportUpdates);
      if (!recipients.length) return { status: 'skipped', reason: 'no_enabled_devices' };

      const response = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(recipients.map(subscription => ({
          to: subscription.token,
          title: 'Atualização da denúncia',
          body: `O andamento de uma das suas denúncias mudou para ${statusLabel(status)}.`,
          sound: 'default',
          channelId: 'default',
          data: {
            type: 'report_update',
            reportId: String(report.id),
            status
          }
        })))
      });
      if (!response.ok) {
        throw new Error(`Expo Push Service retornou HTTP ${response.status}.`);
      }

      const result = await response.json();
      if (!Array.isArray(result.data) || result.data.length !== recipients.length) {
        throw new Error('Expo Push Service retornou uma resposta de tickets inválida.');
      }

      const invalidTokens = [];
      const failedTickets = [];
      result.data.forEach((ticket, index) => {
        if (ticket.status === 'ok') return;
        const code = ticket.details?.error || ticket.message || 'PUSH_DELIVERY_FAILED';
        failedTickets.push(code);
        if (code === 'DeviceNotRegistered') invalidTokens.push(recipients[index].token);
      });
      if (invalidTokens.length) {
        await PushSubscription.destroy({ where: { token: { [Op.in]: invalidTokens } } });
      }
      if (failedTickets.length) {
        console.error('Expo Push Service rejected report update notifications.', {
          reportId: report.id,
          failures: failedTickets
        });
      }
      return {
        status: failedTickets.length ? 'partial' : 'sent',
        delivered: result.data.length - failedTickets.length,
        failed: failedTickets.length
      };
    } catch (error) {
      console.error('Could not deliver a report update notification.', {
        reportId: report?.id,
        error: error instanceof Error ? error.message : String(error)
      });
      return { status: 'failed', delivered: 0 };
    }
  }
}

module.exports = PushNotificationService;
