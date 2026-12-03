const router = require('express').Router();
const auth = require('../middlewares/auth');
const NotificationService = require('../services/NotificationService');
router.post('/revoke', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try { await NotificationService.revokeInstallation(req.body); res.sendStatus(204); } catch (error) { next(error); }
});
router.use(auth, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.get('X-Push-Account') && req.get('X-Push-Account') !== String(req.user.id)) return res.status(409).json({ message: 'A conta mudou durante a operação.', code: 'PUSH_ACCOUNT_CHANGED' });
  next();
});
/**
 * @swagger
 * /notifications/revoke:
 *   post:
 *     summary: Revoga uma autorização de instalação sem conceder acesso à API
 *     description: Exige installationId e revocationKey de 64 caracteres hexadecimais. version opcional restringe compensações tardias. Nunca ativa nem retorna dados. Sem sessão, mas protegido pela capacidade secreta e pelo rate limit global.
 *     security: []
 *     responses:
 *       204: { description: Revogação idempotente }
 *       400: { description: Formato inválido }
 * /notifications/installations/{id}:
 *   get:
 *     summary: Consulta versão da própria instalação para registro condicional
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Dispositivo sem token ou null }
 *       401: { description: Sessão inválida }
 * /notifications/preferences:
 *   get:
 *     summary: Consulta preferências e dispositivos da própria conta, sem tokens
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: enabled e devices (id, platform, enabled, lastSeenAt) }
 *       401: { description: Sessão ausente ou expirada }
 *   patch:
 *     summary: Altera enabled da própria conta; desativar cancela entregas pendentes
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Preferências atualizadas }
 * /notifications/devices:
 *   post:
 *     summary: Registra instalação e token Expo na sessão autenticada
 *     description: Exige installationId UUID, expoPushToken, platform android/ios e consent booleano. revocationKey opcional habilita autorização persistente somente com consentimento explícito. If-Match contém a versão observada ou zero para instalação nova. Sem a capacidade, mantém o contrato temporal legado. Nunca recebe userId ou sessionId do cliente.
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Dispositivo sem token na resposta }
 *       400: { description: Parâmetros inválidos }
 *       409: { description: Token vinculado a outra instalação }
 * /notifications/devices/{id}:
 *   delete:
 *     summary: Desativa um dispositivo da própria conta (idempotente; preserva o registro)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       204: { description: Sem conteúdo, inclusive para IDs de outra conta }
 * /notifications/events/{id}:
 *   get:
 *     summary: Resolve evento da própria conta para detalhes autorizados
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: eventId e denunciaId autorizados }
 *       404: { description: Evento de outra conta ou denúncia removida }
 */
router.get('/preferences', async (req, res, next) => {
  try { res.json(await NotificationService.preferences(req.user.id)); } catch (error) { next(error); }
});
router.get('/installations/:id', async (req, res, next) => {
  try { res.json(await NotificationService.installation(req.user.id, req.params.id)); } catch (error) { next(error); }
});
router.patch('/preferences', async (req, res, next) => {
  try { res.json(await NotificationService.setPreferences(req.user.id, req.body)); } catch (error) { next(error); }
});
router.post('/devices', async (req, res, next) => {
  try { res.json(await NotificationService.register(req.user.id, req.authSession.id, req.body, req.get('If-Match'))); } catch (error) { next(error); }
});
router.delete('/devices/:id', async (req, res, next) => {
  try { await NotificationService.removeDevice(req.user.id, req.params.id, req.get('If-Match')); res.sendStatus(204); } catch (error) { next(error); }
});
router.get('/events/:id', async (req, res, next) => {
  try { res.json(await NotificationService.resolve(req.user.id, req.params.id)); } catch (error) { next(error); }
});
module.exports = router;
