const DenunciaRepository = require('../repositories/DenunciaRepository');
const queueEvents = require('../queue/events');
const { DenunciaHistorico, User, sequelize } = require('../models/rel');
const filterBadWords = require('../utils/filterBadWords');
const AppError = require('../utils/AppError');
const { validateDenuncia } = require('../utils/validateDenuncia');
const { deleteImage } = require('../utils/upload');
const { PERMISSIONS } = require('../constants/accessControl');
const { hasPermission } = require('../utils/authorization');
const { publicReport, publicResults } = require('../utils/publicGeography');
const NotificationService = require('./NotificationService');
const { Op } = require('sequelize');
const { coordinates, locationFingerprint, locationSnapshot, verificationCurrent, stripLocationAudit, LOCATION_DISCLOSURE_STATUS } = require('../utils/locationDisclosure');

function privateLocationResponse(report, requester) {
  const value = report?.get ? report.get({ plain: true }) : { ...report };
  return hasPermission(requester, PERMISSIONS.MODERATION_VIEW)
    ? { ...value, locationReviewToken: locationFingerprint(value) } : stripLocationAudit(value);
}

function removeCensorshipSource(report) {
  const visible = report?.get ? report.get({ plain: true }) : { ...report };
  delete visible.tituloOriginal;
  delete visible.descricaoOriginal;
  return visible;
}

function protectCensorshipSources(result, requester) {
  if (hasPermission(requester, PERMISSIONS.CENSORSHIP_REVIEW)) return result;
  if (Array.isArray(result)) return result.map(removeCensorshipSource);
  if (Array.isArray(result?.data)) return { ...result, data: result.data.map(removeCensorshipSource) };
  return result;
}

class DenunciaService {
  static async create(data, user, { uploadedImages = false, transaction = null } = {}) {
    if (queueEvents.enabled() && !transaction) return sequelize.transaction(tx => this.create(data, user, { uploadedImages, transaction: tx }));
    if (!uploadedImages && (data.imageUrl || data.imageUrls?.length)) throw new AppError('Use o upload de imagens.', 400, 'INVALID_IMAGE_REFERENCE');
    validateDenuncia(data);
    const { titulo, descricao, localizacao, bairro, categoria = 'Outros', latitude, longitude, imageUrl, imageUrls = [] } = data;
    if (!Array.isArray(imageUrls) || imageUrls.length > 4) throw new AppError('Envie no máximo 4 imagens.', 400, 'IMAGE_LIMIT');
    const { id: userId } = user;

    const { hasBadWord: hasBadWordTitulo, filteredText: tituloFiltrado } = filterBadWords(titulo);
    const { hasBadWord: hasBadWordDescricao, filteredText: descricaoFiltrada } = filterBadWords(descricao);

    const denuncia = await DenunciaRepository.create({
      titulo: tituloFiltrado,
      descricao: descricaoFiltrada,
      tituloOriginal: hasBadWordTitulo ? titulo.trim() : null,
      descricaoOriginal: hasBadWordDescricao ? descricao.trim() : null,
      tituloCensurado: hasBadWordTitulo,
      descricaoCensurada: hasBadWordDescricao,
      localizacao: localizacao.trim(),
      bairro: bairro?.trim() || null,
      categoria,
      latitude: latitude == null || String(latitude).trim() === '' ? null : Number(latitude),
      longitude: longitude == null || String(longitude).trim() === '' ? null : Number(longitude),
      imageUrl: imageUrl || null,
      imageUrls,
      userId,
      status: 'pendente',
      resolucaoStatus: 'aberta'
    }, transaction);

    if (queueEvents.enabled()) {
      const event = queueEvents.created(denuncia.id);
      await require('../models/rel').DenunciaOutbox.create({ id: event.eventId, payload: event }, { transaction });
    }

    const hasBadWord = hasBadWordTitulo || hasBadWordDescricao;
    return {
      message: hasBadWord
        ? 'Denúncia enviada para moderação (palavras censuradas).'
        : 'Denúncia enviada para moderação com sucesso.',
      denuncia
    };
  }

  static async moderar(id, status, motivoRejeicao = null, moderatorId = null, transaction = null, locationDisclosure, requester = null) {
    if (!transaction) return sequelize.transaction(tx => this.moderar(id, status, motivoRejeicao, moderatorId, tx, locationDisclosure, requester));
    if (!['pendente', 'aprovada', 'rejeitada'].includes(status)) {
      throw new AppError('Status de moderação inválido.', 400, 'VALIDATION_ERROR');
    }

    const denuncia = await DenunciaRepository.findById(id, transaction);
    if (!denuncia) throw new AppError('Denúncia não encontrada.', 404, 'NOT_FOUND');

    if (status !== 'aprovada' && denuncia.resolucaoStatus === 'resolvida') {
      throw new AppError('Denúncias resolvidas não podem ter a moderação reaberta.', 409, 'REPORT_RESOLVED');
    }

    if (status === 'rejeitada' && !motivoRejeicao?.trim()) {
      throw new AppError('Informe o motivo da rejeição.', 400, 'REJECTION_REASON_REQUIRED');
    }
    const motivo = status === 'rejeitada' ? motivoRejeicao.trim().slice(0, 1000) : null;
    if (denuncia.status === status && (denuncia.motivoRejeicao || null) === motivo) {
      if (locationDisclosure !== undefined) return this.classificarLocalizacao(id, locationDisclosure, requester, transaction);
      return { message: 'Nenhuma alteração para salvar.', denuncia: requester ? privateLocationResponse(denuncia, requester) : denuncia, changed: false };
    }
    const statusAnterior = denuncia.status;
    if (status !== 'aprovada' && denuncia.resolucaoStatus === 'em_andamento') {
      await DenunciaRepository.update(id, { resolucaoStatus: 'aberta', resolucaoAtualizadaEm: null, setorResponsavel: null }, transaction);
      if (moderatorId) await DenunciaHistorico.create({ tipo: 'resolucao', statusAnterior: 'em_andamento', statusNovo: 'aberta', denunciaId: id, userId: moderatorId }, { transaction });
      denuncia.resolucaoStatus = 'aberta';
      denuncia.resolucaoAtualizadaEm = null;
      denuncia.setorResponsavel = null;
    }
    await DenunciaRepository.update(id, { status, motivoRejeicao: motivo }, transaction);
    if (status !== 'aprovada') {
      await DenunciaRepository.clearSocialHistory(id, transaction);
    }
    const history = moderatorId ? await DenunciaHistorico.create({ tipo: 'moderacao', statusAnterior, statusNovo: status, motivo, denunciaId: id, userId: moderatorId }, { transaction }) : null;
    if (statusAnterior !== status && ['aprovada', 'rejeitada'].includes(status)) await NotificationService.record(denuncia, status, history?.id, transaction);
    denuncia.status = status;
    denuncia.motivoRejeicao = motivo;
    if (locationDisclosure !== undefined) {
      const geographic = await this.classificarLocalizacao(id, locationDisclosure, requester, transaction);
      return { message: 'Moderação e classificação geográfica registradas.', denuncia: geographic.denuncia, changed: true };
    }
    return { message: status === 'rejeitada' ? 'Denúncia rejeitada. O autor poderá consultar o motivo e corrigir o registro.' : `Denúncia marcada como ${status}.`, denuncia: requester ? privateLocationResponse(denuncia, requester) : denuncia };
  }

  static async classificarLocalizacao(id, decision, requester, transaction = null) {
    if (!hasPermission(requester, PERMISSIONS.MODERATION_REVIEW)) throw new AppError('Sua conta não pode alterar a classificação geográfica.', 403, 'FORBIDDEN');
    if (!decision || typeof decision !== 'object' || Array.isArray(decision)
      || Object.keys(decision).some(key => !['status', 'confirmed', 'justification', 'reviewToken'].includes(key))
      || !Object.values(LOCATION_DISCLOSURE_STATUS).includes(decision.status)) throw new AppError('Classificação geográfica inválida.', 400, 'VALIDATION_ERROR');
    if (!transaction) return sequelize.transaction(tx => this.classificarLocalizacao(id, decision, requester, tx));
    const report = await DenunciaRepository.findById(id, transaction);
    if (!report) throw new AppError('Denúncia não encontrada.', 404, 'NOT_FOUND');
    const value = report.get ? report.get({ plain: true }) : { ...report };
    const fingerprint = locationFingerprint(value);
    const verified = decision.status === LOCATION_DISCLOSURE_STATUS.PUBLIC_VERIFIED;
    const reason = typeof decision.justification === 'string' ? decision.justification.trim() : '';
    if (reason.length > 1000) throw new AppError('A justificativa deve ter até 1000 caracteres.', 400, 'VALIDATION_ERROR');
    if (verified) {
      if (decision.confirmed !== true || reason.length < 10) throw new AppError('Confirme a análise da localização e informe uma justificativa objetiva com pelo menos 10 caracteres.', 400, 'LOCATION_CONFIRMATION_REQUIRED');
      if (!coordinates(value)) throw new AppError('A verificação exige latitude e longitude válidas.', 400, 'INVALID_COORDINATES');
      if (decision.reviewToken !== fingerprint) throw new AppError('A localização ou o conteúdo foi alterado. Atualize os detalhes e confira novamente antes de verificar.', 409, 'LOCATION_REVIEW_STALE');
    }
    const previous = value.locationDisclosureStatus || LOCATION_DISCLOSURE_STATUS.PROTECTED;
    if (previous === decision.status && (!verified || verificationCurrent(value))) return { message: 'Nenhuma alteração para salvar.', denuncia: privateLocationResponse(report, requester), changed: false };
    const verification = verified ? { moderatorId: requester.id, verifiedAt: new Date().toISOString(), fingerprint } : null;
    const update = { locationDisclosureStatus: decision.status, locationVerification: verification };
    await DenunciaRepository.update(id, update, transaction);
    await DenunciaHistorico.create({ tipo: 'moderacao', statusAnterior: previous, statusNovo: decision.status,
      motivo: reason || 'Localização protegida pela moderação.', denunciaId: id, userId: requester.id,
      geography: { event: verified ? 'location_disclosure_verified' : 'location_disclosure_revoked', source: 'moderator', actorId: requester.id, fingerprint, snapshot: locationSnapshot(value) } }, { transaction });
    if (report.set) report.set(update); else Object.assign(report, update);
    return { message: verified ? 'Local público verificado. A publicação utilizará quatro casas decimais.' : 'Localização protegida. A publicação utilizará duas casas decimais.', denuncia: privateLocationResponse(report, requester), changed: true };
  }

  static async revisarCensura(id, field, manterCensura, moderatorId = null, transaction = null) {
    if (!transaction) return sequelize.transaction(tx => this.revisarCensura(id, field, manterCensura, moderatorId, tx));
    if (!['titulo', 'descricao'].includes(field) || typeof manterCensura !== 'boolean') {
      throw new AppError('Informe um campo e uma decisão de censura válidos.', 400, 'VALIDATION_ERROR');
    }
    const denuncia = await DenunciaRepository.findById(id, transaction);
    if (!denuncia) throw new AppError('Denúncia não encontrada.', 404, 'NOT_FOUND');
    const originalKey = field === 'titulo' ? 'tituloOriginal' : 'descricaoOriginal';
    const flagKey = field === 'titulo' ? 'tituloCensurado' : 'descricaoCensurada';
    const original = denuncia[originalKey];
    if (!original) throw new AppError('Este campo não possui conteúdo censurado para revisão.', 409, 'NOT_CENSORED');
    const value = manterCensura ? filterBadWords(original).filteredText : original;
    const changes = { [field]: value, [flagKey]: manterCensura, [originalKey]: null };
    const before = denuncia.get ? denuncia.get({ plain: true }) : { ...denuncia };
    if (before.locationDisclosureStatus === LOCATION_DISCLOSURE_STATUS.PUBLIC_VERIFIED && locationFingerprint(before) !== locationFingerprint({ ...before, ...changes })) {
      changes.locationDisclosureStatus = LOCATION_DISCLOSURE_STATUS.PROTECTED; changes.locationVerification = null;
      await DenunciaHistorico.create({ tipo: 'moderacao', statusAnterior: LOCATION_DISCLOSURE_STATUS.PUBLIC_VERIFIED, statusNovo: LOCATION_DISCLOSURE_STATUS.PROTECTED,
        motivo: 'Verificação geográfica revogada após revisão do conteúdo da denúncia.', denunciaId: id, userId: moderatorId,
        geography: { event: 'location_disclosure_reset', source: 'censorship_review', actorId: moderatorId, fingerprint: locationFingerprint(before), snapshot: locationSnapshot(before) } }, { transaction });
    }
    await DenunciaRepository.update(id, changes, transaction);
    return { message: manterCensura ? 'A censura foi mantida.' : 'A censura foi removida após revisão.', field, value, censurado: manterCensura };
  }

  static async atualizarResolucao(id, resolucaoStatus, details = {}, moderatorId = null, transaction = null) {
    if (!transaction) return sequelize.transaction(tx => this.atualizarResolucao(id, resolucaoStatus, details, moderatorId, tx));
    if (!['aberta', 'em_andamento', 'resolvida'].includes(resolucaoStatus)) {
      throw new AppError('Status de resolução inválido.', 400, 'VALIDATION_ERROR');
    }

    const denuncia = await DenunciaRepository.findById(id, transaction);
    if (!denuncia) throw new AppError('Denúncia não encontrada.', 404, 'NOT_FOUND');

    if (denuncia.status !== 'aprovada') throw new AppError('Apenas denúncias aprovadas podem ter o andamento atualizado.', 409, 'INVALID_STATUS');
    const setoresPermitidos = [
      'Secretaria de Infraestrutura e Obras',
      'Secretaria de Mobilidade e Trânsito',
      'Secretaria do Verde e Meio Ambiente',
      'Secretaria de Saúde',
      'Secretaria de Educação',
      'Secretaria de Segurança Pública',
      'Serviço de Iluminação Pública',
      'Limpeza Urbana e Zeladoria',
      'Defesa Civil',
      'A definir'
    ];
    const statusAnterior = denuncia.resolucaoStatus;
    const setorResponsavel = typeof details.setorResponsavel === 'string'
      ? details.setorResponsavel.trim().slice(0, 120)
      : '';
    if (setorResponsavel && !setoresPermitidos.includes(setorResponsavel)) {
      throw new AppError('Selecione um setor responsável válido.', 400, 'VALIDATION_ERROR');
    }
    const setorAtual = denuncia.setorResponsavel || '';
    if (denuncia.resolucaoStatus === resolucaoStatus && setorAtual === setorResponsavel) {
      return {
        message: 'Nenhuma alteração para salvar.',
        resolucaoStatus: denuncia.resolucaoStatus,
        setorResponsavel: denuncia.setorResponsavel || null,
        changed: false
      };
    }
    await DenunciaRepository.update(id, {
      resolucaoStatus,
      setorResponsavel: setorResponsavel || null,
      resolucaoAtualizadaEm: new Date()
    }, transaction);
    const history = moderatorId ? await DenunciaHistorico.create({
      tipo: 'resolucao',
      statusAnterior,
      statusNovo: resolucaoStatus,
      responsavel: setorResponsavel || null,
      denunciaId: id,
      userId: moderatorId
    }, { transaction }) : null;
    if (statusAnterior !== resolucaoStatus && ['em_andamento', 'resolvida'].includes(resolucaoStatus)) await NotificationService.record(denuncia, resolucaoStatus, history?.id, transaction);

    return {
      message: 'Andamento e setor responsável atualizados com sucesso.',
      resolucaoStatus,
      setorResponsavel: setorResponsavel || null,
      changed: true
    };
  }

  static async listarTodas(options = {}, requester = null) {
    const result = protectCensorshipSources(await DenunciaRepository.findAll(options), requester);
    return Array.isArray(result) ? result.map(row => privateLocationResponse(row, requester)) : { ...result, data: result.data.map(row => privateLocationResponse(row, requester)) };
  }

  static async listarPublicadas(options = {}) {
    return publicResults(await DenunciaRepository.findApproved(options));
  }

  static async getFiltered(options, requester = null) {
    // Do not let the public search act as an oracle for a redacted house number
    // or for coordinate strings stored by older GPS forms.
    if (options.localizacao && (typeof options.localizacao !== 'string' || /[\d%_]/.test(options.localizacao))) {
      throw new AppError('Na busca pública, informe apenas o nome da via, sem números ou curingas.', 400, 'PRIVATE_LOCATION_FILTER');
    }
    const allowedResolutionStatuses = ['aberta', 'em_andamento', 'resolvida'];
    if (options.resolucaoStatus && !allowedResolutionStatuses.includes(options.resolucaoStatus)) {
      throw new AppError('Selecione um status de resolução válido.', 400, 'VALIDATION_ERROR');
    }
    const result = await DenunciaRepository.findWithFilters(options);
    result.data = await DenunciaRepository.addEngagementStats(result.data, requester?.id);
    return publicResults(result);
  }

  static async buscarPorId(id, requester = null) {
    const denuncia = await DenunciaRepository.findById(id);
    if (!denuncia) throw new AppError('Denúncia não encontrada.', 404, 'NOT_FOUND');
    const canSeePrivate = requester && (
      hasPermission(requester, PERMISSIONS.MODERATION_VIEW) || Number(requester.id) === Number(denuncia.userId)
    );
    if (denuncia.status !== 'aprovada' && !canSeePrivate) {
      throw new AppError('Denúncia não encontrada.', 404, 'NOT_FOUND');
    }
    const visible = denuncia.get ? denuncia.get({ plain: true }) : { ...denuncia };
    if (!hasPermission(requester, PERMISSIONS.CENSORSHIP_REVIEW)) {
      delete visible.tituloOriginal;
      delete visible.descricaoOriginal;
    }
    if (denuncia.status === 'aprovada') {
      const enriched = await DenunciaRepository.addEngagementStats([visible], requester?.id);
      const result = enriched?.[0] || visible;
      return canSeePrivate ? privateLocationResponse(result, requester) : publicReport(result);
    }
    return privateLocationResponse(visible, requester);
  }

  static async buscarHistorico(id, requester = null) {
    const denuncia = await DenunciaRepository.findById(id);
    if (!denuncia) throw new AppError('Denúncia não encontrada.', 404, 'NOT_FOUND');
    const canSee = denuncia.status === 'aprovada' || hasPermission(requester, PERMISSIONS.DENUNCIA_AUDIT_VIEW) || Number(requester?.id) === Number(denuncia.userId);
    if (!canSee) throw new AppError('Denúncia não encontrada.', 404, 'NOT_FOUND');
    return DenunciaHistorico.findAll({
      where: { denunciaId: id, ...(!hasPermission(requester, PERMISSIONS.DENUNCIA_AUDIT_VIEW) ? { geography: { [Op.is]: null } } : {}) },
      include: [{ model: User, attributes: ['id', 'username', 'avatarUrl'] }],
      order: [['createdAt', 'DESC']]
    });
  }

  static async buscarPorUsuario(userId, requester = null) {
    return (await DenunciaRepository.findByUserId(userId)).map(row => privateLocationResponse(row, requester));
  }

  static async buscarPublicadasPorUsuario(userId, options) {
    return publicResults(await DenunciaRepository.findApprovedByUserId(userId, options));
  }

  static async atualizar(id, data, userIdToken, { uploadedImages = false } = {}, transaction = null) {
    if (!transaction) return sequelize.transaction(tx => this.atualizar(id, data, userIdToken, { uploadedImages }, tx));
    if (!uploadedImages && ('imageUrl' in data || 'imageUrls' in data)) throw new AppError('Use o upload de imagens.', 400, 'INVALID_IMAGE_REFERENCE');
    const denuncia = await DenunciaRepository.findById(id, transaction);
    if (!denuncia) throw new AppError('Denúncia não encontrada.', 404, 'NOT_FOUND');
    if (Number(denuncia.userId) !== Number(userIdToken)) {
      throw new AppError('Você não tem permissão para atualizar esta denúncia.', 403, 'FORBIDDEN');
    }
    if (denuncia.status !== 'rejeitada') {
      throw new AppError('Apenas denúncias rejeitadas podem ser editadas.', 409, 'INVALID_STATUS');
    }
    validateDenuncia(data, { partial: true });

    const allowed = ['titulo', 'descricao', 'localizacao', 'bairro', 'categoria', 'latitude', 'longitude', 'imageUrl', 'imageUrls'];
    const dadosAtualizados = Object.fromEntries(
      Object.entries(data).filter(([key]) => allowed.includes(key))
    );
    for (const coordinate of ['latitude', 'longitude']) {
      if (coordinate in dadosAtualizados && (
        dadosAtualizados[coordinate] == null ||
        (typeof dadosAtualizados[coordinate] === 'string' && !dadosAtualizados[coordinate].trim())
      )) {
        dadosAtualizados[coordinate] = null;
      }
      else if (coordinate in dadosAtualizados) dadosAtualizados[coordinate] = Number(dadosAtualizados[coordinate]);
    }
    if ('bairro' in dadosAtualizados) dadosAtualizados.bairro = dadosAtualizados.bairro?.trim() || null;
    if (dadosAtualizados.imageUrls && (!Array.isArray(dadosAtualizados.imageUrls) || dadosAtualizados.imageUrls.length > 4)) throw new AppError('Envie no máximo 4 imagens.', 400, 'IMAGE_LIMIT');
    if (data.titulo !== undefined) {
      const result = filterBadWords(data.titulo);
      dadosAtualizados.titulo = result.filteredText;
      dadosAtualizados.tituloOriginal = result.hasBadWord ? data.titulo.trim() : null;
      dadosAtualizados.tituloCensurado = result.hasBadWord;
    }
    if (data.descricao !== undefined) {
      const result = filterBadWords(data.descricao);
      dadosAtualizados.descricao = result.filteredText;
      dadosAtualizados.descricaoOriginal = result.hasBadWord ? data.descricao.trim() : null;
      dadosAtualizados.descricaoCensurada = result.hasBadWord;
    }
    dadosAtualizados.status = 'pendente';
    dadosAtualizados.motivoRejeicao = null;

    const before = denuncia.get ? denuncia.get({ plain: true }) : { ...denuncia };
    const next = { ...before, ...dadosAtualizados };
    const resetLocation = before.locationDisclosureStatus === LOCATION_DISCLOSURE_STATUS.PUBLIC_VERIFIED && locationFingerprint(before) !== locationFingerprint(next);
    if (resetLocation) {
      dadosAtualizados.locationDisclosureStatus = LOCATION_DISCLOSURE_STATUS.PROTECTED;
      dadosAtualizados.locationVerification = null;
    }

    await DenunciaRepository.update(id, dadosAtualizados, transaction);
    if (resetLocation) await DenunciaHistorico.create({ tipo: 'moderacao', statusAnterior: LOCATION_DISCLOSURE_STATUS.PUBLIC_VERIFIED, statusNovo: LOCATION_DISCLOSURE_STATUS.PROTECTED,
      motivo: 'Verificação geográfica revogada automaticamente após alteração das informações da denúncia.', denunciaId: id, userId: userIdToken,
      geography: { event: 'location_disclosure_reset', source: 'author_edit', actorId: userIdToken, previousFingerprint: before.locationVerification?.fingerprint, fingerprint: locationFingerprint(next), snapshot: locationSnapshot(before) } }, { transaction });
    await DenunciaRepository.clearSocialHistory(id, transaction);
    return { message: 'Denúncia atualizada e reenviada para moderação.' };
  }

  static async deletar(id, userId) {
    const denuncia = await DenunciaRepository.findById(id);
    if (!denuncia) throw new AppError('Denúncia não encontrada.', 404, 'NOT_FOUND');
    if (Number(denuncia.userId) !== Number(userId)) {
      throw new AppError('Você não tem permissão para excluir esta denúncia.', 403, 'FORBIDDEN');
    }
    if (denuncia.status === 'aprovada') {
      throw new AppError('Denúncias publicadas são preservadas no histórico público.', 409, 'INVALID_STATUS');
    }
    await DenunciaRepository.delete(id);
    const images = denuncia.imageUrls?.length ? denuncia.imageUrls : [denuncia.imageUrl];
    await Promise.all(images.filter(Boolean).map(url => deleteImage(url).catch(() => {})));
    return { message: 'Denúncia excluída com sucesso.' };
  }
}

module.exports = DenunciaService;
