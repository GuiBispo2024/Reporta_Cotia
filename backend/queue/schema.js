module.exports = D => ({
  DenunciaOutbox: {
    id: { type: D.UUID, primaryKey: true },
    payload: { type: D.JSON, allowNull: false },
    publishedAt: { type: D.DATE },
    attempts: { type: D.INTEGER, allowNull: false, defaultValue: 0 },
    availableAt: { type: D.DATE, allowNull: false, defaultValue: D.NOW }
  },
  DenunciaImageProcessing: {
    eventId: { type: D.UUID, primaryKey: true },
    denunciaId: { type: D.INTEGER, allowNull: false },
    imageCount: { type: D.INTEGER, allowNull: false },
    status: { type: D.STRING(32), allowNull: false },
    processedAt: { type: D.DATE, allowNull: false }
  },
  DenunciaQuarantine: {
    messageId: { type: D.STRING(128), primaryKey: true },
    digest: { type: D.STRING(64), allowNull: false },
    event: { type: D.JSON },
    reason: { type: D.STRING(40), allowNull: false },
    dequeueCount: { type: D.INTEGER, allowNull: false }
  }
});
