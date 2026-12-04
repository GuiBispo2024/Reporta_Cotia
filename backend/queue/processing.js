const { createHash } = require('crypto');
const { Op } = require('sequelize');
const { parse } = require('./events');

// Publish before marking: a crash can duplicate delivery, but cannot lose an event.
async function publishOne(db, queue) {
  return db.sequelize.transaction(async transaction => {
    const row = await db.DenunciaOutbox.findOne({
      where: { publishedAt: null, availableAt: { [Op.lte]: new Date() } },
      order: [['createdAt', 'ASC']], transaction, lock: transaction.LOCK.UPDATE, skipLocked: true
    });
    if (!row) return false;
    try {
      const event = parse(JSON.stringify(row.payload));
      await queue.sendMessage(JSON.stringify(event), { messageTimeToLive: -1 });
    } catch {
      await row.update({ attempts: row.attempts + 1,
        availableAt: new Date(Date.now() + Math.min(3600, 2 ** Math.min(row.attempts + 1, 12)) * 1000)
      }, { transaction });
      return false;
    }
    await row.update({ publishedAt: new Date() }, { transaction });
    return true;
  });
}

async function processEvent(db, event) {
  return db.sequelize.transaction(async transaction => {
    // Serialize by report, including different event IDs referring to the same report.
    const report = await db.Denuncia.findByPk(event.denunciaId, { transaction, lock: transaction.LOCK.UPDATE });
    if (await db.DenunciaImageProcessing.findByPk(event.eventId, { transaction })) return 'duplicate';
    if (!report) {
      const error = new Error('REPORT_MISSING'); error.permanent = true; throw error;
    }
    const images = report.imageUrls?.length ? report.imageUrls : [report.imageUrl].filter(Boolean);
    if (!Array.isArray(images) || images.length > 4 || images.some(x => typeof x !== 'string' || !x || x.startsWith('data:'))) {
      const error = new Error('INVALID_IMAGE_REFERENCES'); error.permanent = true; throw error;
    }
    // Inventory of persisted references; no changes to private blobs or moderation.
    await db.DenunciaImageProcessing.create({ eventId: event.eventId, denunciaId: event.denunciaId,
      imageCount: new Set(images).size, status: 'inventoried', processedAt: new Date()
    }, { transaction });
    return 'processed';
  });
}

async function consume(db, queue, message) {
  let event;
  try { event = parse(message.messageText); } catch { /* Quarantine without retaining untrusted personal data. */ }
  let reason = event ? null : 'INVALID_EVENT';
  if (event) {
    try {
      await processEvent(db, event);
    } catch (error) {
      if (!error.permanent && message.dequeueCount < 5) {
        await queue.updateMessage(message.messageId, message.popReceipt, undefined,
          Math.min(300, 2 ** message.dequeueCount * 5));
        return 'retry';
      }
      reason = error.permanent ? error.message : 'RETRIES_EXHAUSTED';
    }
  }
  if (reason) {
    await db.DenunciaQuarantine.findOrCreate({ where: { messageId: message.messageId }, defaults: {
      digest: createHash('sha256').update(message.messageText).digest('hex'),
      event: event || null, reason, dequeueCount: message.dequeueCount
    } });
  }
  // If processing/quarantine commit or deletion fails, visibility expiry redelivers.
  await queue.deleteMessage(message.messageId, message.popReceipt);
  return reason ? 'quarantined' : 'completed';
}
module.exports = { publishOne, processEvent, consume };
