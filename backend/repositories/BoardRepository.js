const { Denuncia, Comment, BoardExportHistory, User, sequelize } = require('../models/rel');
const { Op } = require('sequelize');
const { legacyNeighborhood } = require('../analytics/quality');
const withNeighborhood = record => {
  const report = record.get ? record.get({ plain: true }) : record;
  // Verification is bound to the stored neighborhood, not a synthesized label.
  if (report.locationVerification) return report;
  return { ...report, bairro: report.bairro?.trim() || legacyNeighborhood(report.localizacao) || null };
};

const REPORT_FIELDS = ['id', 'titulo', 'descricao', 'localizacao', 'bairro', 'categoria', 'status', 'resolucaoStatus', 'setorResponsavel', 'motivoRejeicao', 'createdAt', 'updatedAt', 'resolucaoAtualizadaEm', 'latitude', 'longitude', 'locationDisclosureStatus', 'locationVerification'];
const EXPORT_FIELDS = ['id', 'titulo', 'localizacao', 'bairro', 'categoria', 'status', 'resolucaoStatus', 'setorResponsavel', 'createdAt', 'updatedAt'];
const MAP_FIELDS = REPORT_FIELDS;

class BoardRepository {
  static grouped(where, fields, transaction = null) {
    return Denuncia.findAll({
      where,
      attributes: [...fields, [sequelize.fn('COUNT', sequelize.col('id')), 'total']],
      group: fields,
      raw: true,
      ...(transaction ? { transaction } : {})
    });
  }

  static async reports(where, page, limit) {
    const reports = await Denuncia.findAll({
      where,
      attributes: REPORT_FIELDS,
      order: [['createdAt', 'DESC'], ['id', 'DESC']],
      limit,
      offset: (page - 1) * limit
    });
    return reports.map(withNeighborhood);
  }

  static async heatmapCells(where, { precision = 3, minReports = 3, limit = 1000 } = {}) {
    const latitudeCell = sequelize.fn('ROUND', sequelize.col('latitude'), precision);
    const longitudeCell = sequelize.fn('ROUND', sequelize.col('longitude'), precision);
    const reportCount = sequelize.fn('COUNT', sequelize.col('id'));
    const rows = await Denuncia.findAll({
      where: {
        ...where,
        latitude: { [Op.ne]: null },
        longitude: { [Op.ne]: null }
      },
      attributes: [
        [latitudeCell, 'latitude'],
        [longitudeCell, 'longitude'],
        [reportCount, 'total']
      ],
      group: [latitudeCell, longitudeCell],
      having: sequelize.where(reportCount, { [Op.gte]: minReports }),
      order: [[reportCount, 'DESC']],
      limit,
      raw: true
    });

    return rows.map(cell => ({
      latitude: Number(cell.latitude),
      longitude: Number(cell.longitude),
      total: Number(cell.total)
    }));
  }

  static async mapPoints(where, limit = 500, transaction = null) {
    const mapWhere = {
      ...where,
      latitude: { [Op.ne]: null },
      longitude: { [Op.ne]: null },
      [Op.and]: [{ latitude: { [Op.between]: [-90, 90] } }, { longitude: { [Op.between]: [-180, 180] } }]
    };
    const [points, total] = await Promise.all([
      Denuncia.findAll({
        where: mapWhere,
        attributes: MAP_FIELDS,
        order: [['createdAt', 'DESC'], ['id', 'DESC']],
        limit,
        raw: true,
        ...(transaction ? { transaction } : {})
      }),
      Denuncia.count({ where: mapWhere, ...(transaction ? { transaction } : {}) })
    ]);

    return { points: points.map(withNeighborhood), total, limit, truncated: total > points.length };
  }

  static async moderationIndicators(where) {
    const [censoredReports, censoredComments, rejectionReasons] = await Promise.all([
      Denuncia.count({
        where: {
          ...where,
          [Op.or]: [{ tituloCensurado: true }, { descricaoCensurada: true }]
        }
      }),
      Comment.count({
        where: { censurado: true },
        include: [{
          model: Denuncia,
          attributes: [],
          where,
          required: true
        }]
      }),
      Denuncia.findAll({
        where: {
          ...where,
          status: 'rejeitada',
          motivoRejeicao: { [Op.ne]: null }
        },
        attributes: ['motivoRejeicao', [sequelize.fn('COUNT', sequelize.col('Denuncia.id')), 'total']],
        group: ['motivoRejeicao'],
        order: [[sequelize.literal('total'), 'DESC'], ['motivoRejeicao', 'ASC']],
        limit: 5,
        raw: true
      })
    ]);

    return {
      censoredReports,
      censoredComments,
      rejectionReasons: rejectionReasons.map(item => ({
        label: item.motivoRejeicao,
        total: Number(item.total)
      }))
    };
  }

  static async exportReports(where) {
    const reports = await Denuncia.findAll({
      where,
      attributes: EXPORT_FIELDS,
      order: [['createdAt', 'DESC'], ['id', 'DESC']],
      raw: true
    });
    return reports.map(withNeighborhood);
  }

  static recordExportAudit(data) {
    return BoardExportHistory.create(data);
  }

  static async exportAuditHistory({ page, limit, sort }) {
    const { rows, count } = await BoardExportHistory.findAndCountAll({
      order: [['createdAt', sort === 'oldest' ? 'ASC' : 'DESC'], ['id', sort === 'oldest' ? 'ASC' : 'DESC']],
      limit,
      offset: (page - 1) * limit
    });
    const userIds = [...new Set(rows.map(item => item.userId))];
    const users = userIds.length
      ? await User.findAll({ where: { id: { [Op.in]: userIds } }, attributes: ['id', 'username'], raw: true })
      : [];
    const usernames = new Map(users.map(user => [Number(user.id), user.username]));
    return {
      data: rows.map(item => ({
        id: item.id,
        user: { id: item.userId, username: usernames.get(Number(item.userId)) || 'Usuário removido' },
        format: item.format,
        filters: item.filters,
        recordCount: item.recordCount,
        createdAt: item.createdAt
      })),
      total: count,
      page,
      limit,
      totalPages: Math.ceil(count / limit)
    };
  }
}

module.exports = BoardRepository;
