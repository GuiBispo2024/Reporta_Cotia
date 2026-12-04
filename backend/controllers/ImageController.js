const express = require('express');
const { pipeline } = require('stream/promises');
const references = require('../storage/references');
const optionalAuth = require('../middlewares/optionalAuth');
const { hasPermission } = require('../utils/authorization');
const { PERMISSIONS } = require('../constants/accessControl');
const images = require('../storage/images');
const AppError = require('../utils/AppError');
const router = express.Router();

router.use(['/uploads', '/media/azure'], (req, res, next) => {
  res.set('Cache-Control', 'private, no-store, max-age=0');
  res.vary('Authorization');
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});
router.get(['/uploads/:filename', '/media/azure/:folder/:filename'], optionalAuth, async (req, res, next) => {
  try {
    const ref = images.reference(req.path);
    if (!ref) throw new AppError('Imagem não encontrada.', 404, 'NOT_FOUND');
    // Restrict candidates in SQL, then compare normalized references exactly.
    // JSON is used by both PostgreSQL and SQLite, without requiring a schema migration.
    const reports = await references.reports(ref);
    // A private report wins if a legacy object is referenced by multiple records.
    const allowed = report => report.status === 'aprovada' || (req.user && (
      Number(req.user.id) === Number(report.userId) || hasPermission(req.user, PERMISSIONS.MODERATION_VIEW)
    ));
    let authorized = reports.length > 0 && reports.every(allowed);
    if (!reports.length) {
      // Avatars are already part of the public profile contract.
      authorized = (await references.avatars(ref)).length > 0;
    }
    if (!authorized) throw new AppError('Imagem não encontrada.', 404, 'NOT_FOUND');
    const stream = await images.read(ref);
    const extension = ref.key.split('.').pop().toLowerCase();
    res.type(extension === 'jpg' ? 'jpeg' : extension);
    await pipeline(stream, res);
  } catch (error) {
    if (res.headersSent) return res.destroy();
    next(error);
  }
});
module.exports = router;
