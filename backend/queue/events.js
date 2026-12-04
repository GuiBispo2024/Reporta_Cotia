const { randomUUID } = require('crypto');
function enabled() {
  const value = process.env.AZURE_QUEUE_ENABLED;
  if (value && !['true', 'false'].includes(value)) throw new Error('Invalid AZURE_QUEUE_ENABLED');
  return value === 'true';
}
function created(denunciaId) {
  return { type: 'denuncia.created', version: 1, eventId: randomUUID(), denunciaId, occurredAt: new Date().toISOString() };
}
function parse(text) {
  const e = JSON.parse(text);
  if (!e || Object.keys(e).sort().join() !== 'denunciaId,eventId,occurredAt,type,version' ||
    e.type !== 'denuncia.created' || e.version !== 1 ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(e.eventId) ||
    !Number.isSafeInteger(e.denunciaId) || e.denunciaId < 1 ||
    typeof e.occurredAt !== 'string' || !Number.isFinite(Date.parse(e.occurredAt))) throw new Error('INVALID_EVENT');
  return e;
}
module.exports = { enabled, created, parse };
