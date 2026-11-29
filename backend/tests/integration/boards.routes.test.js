const request = require('supertest');
const ExcelJS = require('exceljs');
const app = require('../../app');
const { refreshAnalytics } = require('../../analytics/process');
const { sequelize, User, Role, Permission, Denuncia, DenunciaHistorico, Comment, BoardExportHistory } = require('../../models/rel');

describe('Boards pessoais e analíticos', () => {
  let citizen, analyst, auditor, other;
  const binaryParser = (response, callback) => {
    const chunks = [];
    response.on('data', chunk => chunks.push(chunk));
    response.on('end', () => callback(null, Buffer.concat(chunks)));
  };
  const account = async name => {
    await request(app).post('/users').send({ username: name, email: `${name}@example.com`, password: '123456' });
    const login = await request(app).post('/users/login').send({ email: `${name}@example.com`, password: '123456' });
    return { token: login.body.token, id: login.body.user.id };
  };
  const get = (path, user, query = {}) => request(app).get(path).set('Authorization', `Bearer ${user.token}`).query(query);
  beforeAll(async () => {
    await sequelize.sync({ force: true });
    citizen = await account('board-citizen');
    other = await account('board-other');
    analyst = await account('board-analyst');
    auditor = await account('board-auditor');
    const [permission, publicPermission, exportPermission, auditPermission] = await Promise.all([
      Permission.create({ key: 'dashboard.full.view', description: 'Consultar painel completo' }),
      Permission.create({ key: 'dashboard.public.view', description: 'Consultar indicadores públicos' }),
      Permission.create({ key: 'dashboard.export', description: 'Exportar painel completo' }),
      Permission.create({ key: 'dashboard.audit.view', description: 'Consultar auditoria de exportações' })
    ]);
    const role = await Role.create({ name: 'ANALYST', description: 'Analista' });
    await role.addPermissions([permission, exportPermission]);
    await (await User.findByPk(analyst.id)).addRole(role);
    const auditRole = await Role.create({ name: 'BOARD_AUDITOR', description: 'Auditoria dos boards' });
    await auditRole.addPermission(auditPermission);
    await (await User.findByPk(auditor.id)).addRole(auditRole);
    const citizenRole = await Role.findOne({ where: { name: 'CITIZEN' } });
    await citizenRole.addPermission(publicPermission);
    await Denuncia.bulkCreate([
      ...Array.from({ length: 3 }, (_, i) => ({ titulo: `Minha aberta ${i}`, status: 'aprovada', resolucaoStatus: 'aberta', latitude: -23.6000 - i * 0.0001, longitude: -46.9200 - i * 0.0001, userId: citizen.id })),
      { titulo: 'Minha resolvida', bairro: 'Granja Viana', status: 'aprovada', resolucaoStatus: 'resolvida', latitude: -23.63, longitude: -46.95, createdAt: new Date('2026-01-15T12:00:00.000Z'), userId: citizen.id },
      { titulo: 'Minha pendente', status: 'pendente', latitude: -23.6003, longitude: -46.9203, userId: citizen.id },
      { titulo: 'Privada de outro autor', status: 'rejeitada', tituloCensurado: true, motivoRejeicao: 'Endereço insuficiente', latitude: -23.6004, longitude: -46.9204, userId: other.id }
    ].map(report => ({ descricao: 'Descrição pública', localizacao: 'Cotia', bairro: 'Centro', categoria: 'Outros', setorResponsavel: 'Defesa Civil', tituloOriginal: 'Texto reservado para censura', ...report })));
    const resolvedReport = await Denuncia.findOne({ where: { titulo: 'Minha resolvida' } });
    await Comment.create({ comentario: 'Conteúdo ocultado', censurado: true, denunciaId: resolvedReport.id, userId: citizen.id });
    await DenunciaHistorico.bulkCreate([
      { tipo: 'moderacao', statusAnterior: 'pendente', statusNovo: 'aprovada', denunciaId: resolvedReport.id, createdAt: new Date('2026-01-16T12:00:00.000Z') },
      { tipo: 'resolucao', statusAnterior: 'aberta', statusNovo: 'resolvida', denunciaId: resolvedReport.id, createdAt: new Date('2026-01-18T12:00:00.000Z') }
    ]);
    await refreshAnalytics();
  });
  afterAll(() => sequelize.close());

  test('exige login e impede que cidadão acesse o board analítico', async () => {
    expect((await request(app).get('/boards/mine')).status).toBe(401);
    expect((await get('/boards/analytics', citizen)).status).toBe(403);
  });
  test('board pessoal usa o autor autenticado, sem vazar registros ou contagens', async () => {
    const response = await get('/boards/mine', citizen, { userId: other.id });
    expect(response.status).toBe(200);
    expect(response.body.summary).toMatchObject({ total: 5, aberta: 3, resolvida: 1, pendente: 1, rejeitada: 0, resolutionRate: 25 });
    expect(JSON.stringify(response.body)).not.toContain('Privada de outro autor');
    expect(JSON.stringify(response.body)).not.toContain('tituloOriginal');
    expect(response.body).not.toHaveProperty('map');
    expect(response.body).not.toHaveProperty('moderation');
    expect(response.body).not.toHaveProperty('comparison');
    expect(response.body).not.toHaveProperty('categoryTrend');
  });
  test('board comunitário mostra somente denúncias aprovadas e indicadores agregados', async () => {
    const response = await get('/boards/public', citizen);
    expect(response.status).toBe(200);
    expect(response.body.scope).toBe('public');
    expect(Number.isNaN(Date.parse(response.body.generatedAt))).toBe(false);
    expect(response.body.summary).toMatchObject({ total: 4, aberta: 3, resolvida: 1, pendente: 0, rejeitada: 0 });
    expect(response.body.columns.map(column => column.key)).toEqual(['aberta', 'em_andamento', 'resolvida']);
    expect(response.body.breakdown).not.toHaveProperty('locations');
    expect(response.body.breakdown.neighborhoods).toEqual([{ label: 'Centro', total: 3 }, { label: 'Granja Viana', total: 1 }]);
    expect(response.body).not.toHaveProperty('map');
    expect(response.body).not.toHaveProperty('moderation');
    expect(response.body).not.toHaveProperty('comparison');
    expect(response.body).not.toHaveProperty('categoryTrend');
    for (const report of response.body.columns.flatMap(column => column.reports)) {
      expect(report.locationPrecision).toBe(2);
      expect(report.latitude).toBe(Number(report.latitude.toFixed(2)));
      expect(report.longitude).toBe(Number(report.longitude.toFixed(2)));
      expect(report).not.toHaveProperty('locationVerification');
    }
    expect(JSON.stringify(response.body)).not.toContain('Minha pendente');
    expect(JSON.stringify(response.body)).not.toContain('Privada de outro autor');
    expect((await get('/boards/public', citizen, { column: 'rejeitada' })).status).toBe(400);
  });
  test('contrato do resumo mobile mantém totais globais com uma coluna limitada e ignora outro proprietário', async () => {
    const created = await Denuncia.bulkCreate([
      { titulo: 'Andamento temporário', status: 'aprovada', resolucaoStatus: 'em_andamento' },
      { titulo: 'Rejeitada temporária', status: 'rejeitada', resolucaoStatus: 'aberta' },
    ].map(report => ({ ...report, descricao: 'Teste do board mobile', localizacao: 'Cotia', categoria: 'Outros', userId: citizen.id })));
    try {
      const complete = await get('/boards/mine', citizen);
      const limited = await get('/boards/mine', citizen, { column: 'pendente', limit: 1, userId: other.id });
      expect(limited.status).toBe(200);
      expect(limited.body.scope).toBe('mine');
      expect(limited.body.summary).toEqual(complete.body.summary);
      expect(limited.body.summary).toMatchObject({ total: 7, pendente: 1, approved: 5, rejeitada: 1, em_andamento: 1, resolvida: 1 });
      expect(limited.body.columns).toHaveLength(1);
      expect(limited.body.columns[0]).toMatchObject({ key: 'pendente', total: 1 });
      expect(limited.body.columns[0].reports).toHaveLength(1);
      expect(JSON.stringify(limited.body)).not.toContain('Privada de outro autor');
      await created[0].update({ resolucaoStatus: 'resolvida' });
      const refreshed = await get('/boards/mine', citizen, { column: 'pendente', limit: 1 });
      expect(refreshed.body.summary).toMatchObject({ total: 7, approved: 5, em_andamento: 0, resolvida: 2 });
    } finally {
      await Denuncia.destroy({ where: { id: created.map(report => report.id) } });
    }
  });
  test('conta autenticada sem denúncias recebe zeros no contrato mobile', async () => {
    const response = await get('/boards/mine', auditor, { column: 'pendente', limit: 1 });
    expect(response.status).toBe(200);
    expect(response.body.summary).toMatchObject({ total: 0, pendente: 0, approved: 0, rejeitada: 0, em_andamento: 0, resolvida: 0 });
  });
  test('mapas de calor respeitam escopo, filtros, permissões e privacidade', async () => {
    expect((await request(app).get('/boards/public/heatmap')).status).toBe(401);
    expect((await get('/boards/analytics/heatmap', citizen)).status).toBe(403);

    const publicResponse = await get('/boards/public/heatmap', citizen);
    expect(publicResponse.status).toBe(200);
    expect(publicResponse.body).toMatchObject({
      scope: 'public',
      cells: [{ latitude: -23.6, longitude: -46.92, total: 3 }],
      summary: { cells: 1, representedReports: 3, maxIntensity: 3, truncated: false },
      privacy: { coordinatePrecision: 2, minimumReportsPerCell: 3 }
    });
    expect(Number.isNaN(Date.parse(publicResponse.body.generatedAt))).toBe(false);
    expect(JSON.stringify(publicResponse.body)).not.toMatch(/Minha aberta|Cotia|userId|localizacao|titulo/);

    const analyticalResponse = await get('/boards/analytics/heatmap', analyst);
    expect(analyticalResponse.status).toBe(200);
    expect(analyticalResponse.body).toMatchObject({
      scope: 'analytical',
      cells: [{ latitude: -23.6, longitude: -46.92, total: 5 }],
      summary: { cells: 1, representedReports: 5, maxIntensity: 5, truncated: false }
    });

    const filtered = await get('/boards/analytics/heatmap', analyst, { categoria: 'Inexistente' });
    expect(filtered.body.cells).toEqual([]);
    expect(filtered.body.summary).toMatchObject({ cells: 0, representedReports: 0, maxIntensity: 0 });
    expect(filtered.body.filters.categoria).toBe('Inexistente');
    expect((await get('/boards/public/heatmap', citizen, { dataInicio: '20/01/2026' })).status).toBe(400);
  });
  test('pontos individuais são carregados separadamente e respeitam o escopo do board', async () => {
    expect((await request(app).get('/boards/public/map-points')).status).toBe(401);
    expect((await get('/boards/analytics/map-points', citizen)).status).toBe(403);

    const publicResponse = await get('/boards/public/map-points', citizen);
    expect(publicResponse.status).toBe(200);
    expect(publicResponse.body).toMatchObject({
      scope: 'public',
      total: 4,
      limit: 500,
      truncated: false
    });
    expect(publicResponse.body.points).toHaveLength(4);
    expect(publicResponse.body.points.every(point => point.status === 'aprovada')).toBe(true);
    expect(publicResponse.body.points[0]).toEqual(expect.objectContaining({
      id: expect.any(Number),
      titulo: expect.any(String),
      descricao: expect.any(String),
      latitude: expect.anything(),
      longitude: expect.anything()
    }));
    expect(JSON.stringify(publicResponse.body)).not.toContain('Privada de outro autor');
    expect(JSON.stringify(publicResponse.body)).not.toContain('tituloOriginal');

    const analyticalResponse = await get('/boards/analytics/map-points', analyst);
    expect(analyticalResponse.status).toBe(200);
    expect(analyticalResponse.body.total).toBe(6);
    expect(analyticalResponse.body.points.some(point => point.titulo === 'Privada de outro autor')).toBe(true);
    expect(JSON.stringify(analyticalResponse.body)).not.toContain('Texto reservado para censura');

    const filtered = await get('/boards/public/map-points', citizen, { bairro: 'Granja Viana' });
    expect(filtered.body.total).toBe(1);
    expect(filtered.body.points[0].titulo).toBe('Minha resolvida');
    expect(filtered.body.filters.bairro).toBe('Granja Viana');
    expect((await get('/boards/public/map-points', citizen, { dataInicio: '20/01/2026' })).status).toBe(400);
  });
  test('pagina cada coluna sem alterar os indicadores gerais', async () => {
    const first = await get('/boards/mine', citizen, { column: 'aberta', limit: 2 });
    const next = await get('/boards/mine', citizen, { column: 'aberta', limit: 2, page: 2 });
    expect(first.body.columns).toHaveLength(1);
    expect(first.body.columns[0]).toMatchObject({ total: 3, totalPages: 2, page: 1 });
    expect(next.body.columns[0].reports).toHaveLength(1);
    expect(next.body.summary.total).toBe(5);
    expect(first.body.columns[0].reports.map(item => item.id)).not.toContain(next.body.columns[0].reports[0].id);
  });
  test('analista vê totais, distribuição e detalhes, sem originais censurados', async () => {
    const response = await get('/boards/analytics', analyst);
    expect(response.status).toBe(200);
    expect(response.body.summary.total).toBe(6);
    expect(response.body.breakdown.categories).toEqual([{ label: 'Outros', total: 6 }]);
    expect(response.body.breakdown.neighborhoods).toEqual([{ label: 'Centro', total: 5 }, { label: 'Granja Viana', total: 1 }]);
    expect(response.body).not.toHaveProperty('map');
    expect(JSON.stringify(response.body)).not.toMatch(/"latitude"|"longitude"/);
    expect(response.body.metrics).toEqual({
      averageModerationHours: 24,
      averageResolutionHours: 48,
      moderationSampleSize: 1,
      resolutionSampleSize: 1
    });
    expect(response.body.moderation).toEqual({
      pending: 1,
      approved: 4,
      rejected: 1,
      censoredReports: 1,
      censoredComments: 1,
      censoredTotal: 2,
      rejectionReasons: [{ label: 'Endereço insuficiente', total: 1 }]
    });
    expect(response.body).not.toHaveProperty('comparison');
    expect(response.body.trend.reduce((total, item) => total + item.total, 0)).toBe(6);
    expect(response.body.trend).toContainEqual({ period: '2026-01', total: 1 });
    const otherCategoryTrend = response.body.categoryTrend.series.find(item => item.label === 'Outros');
    const januaryIndex = response.body.categoryTrend.periods.indexOf('2026-01');
    expect(otherCategoryTrend.total).toBe(6);
    expect(otherCategoryTrend.values[januaryIndex]).toBe(1);
    expect(response.body.columns.find(item => item.key === 'rejeitada').reports[0].titulo).toBe('Privada de outro autor');
    expect(JSON.stringify(response.body)).not.toContain('Texto reservado para censura');
  });
  test('filtra indicadores e colunas pelo período inclusivo informado', async () => {
    const previousReport = await Denuncia.create({
      titulo: 'Denúncia do período anterior',
      descricao: 'Registro usado na comparação',
      localizacao: 'Cotia',
      bairro: 'Centro',
      categoria: 'Outros',
      setorResponsavel: 'Defesa Civil',
      status: 'aprovada',
      resolucaoStatus: 'aberta',
      createdAt: new Date('2025-12-15T12:00:00.000Z'),
      userId: citizen.id
    });
    await refreshAnalytics();
    const response = await get('/boards/analytics', analyst, { dataInicio: '2026-01-01', dataFim: '2026-01-31' });
    await previousReport.destroy();
    await refreshAnalytics();
    expect(response.status).toBe(200);
    expect(response.body.summary).toMatchObject({ total: 1, resolvida: 1 });
    expect(response.body.columns.find(item => item.key === 'resolvida').reports[0].titulo).toBe('Minha resolvida');
    expect(response.body.breakdown.categories).toEqual([{ label: 'Outros', total: 1 }]);
    expect(response.body.breakdown.neighborhoods).toEqual([{ label: 'Granja Viana', total: 1 }]);
    expect(response.body.trend).toEqual([{ period: '2026-01', total: 1 }]);
    expect(response.body.categoryTrend).toEqual({
      periods: ['2026-01'],
      series: [{ label: 'Outros', total: 1, values: [1] }]
    });
    expect(response.body.filters).toMatchObject({ dataInicio: '2026-01-01', dataFim: '2026-01-31' });
    expect(response.body.moderation).toMatchObject({
      pending: 0,
      approved: 1,
      rejected: 0,
      censoredReports: 0,
      censoredComments: 1,
      censoredTotal: 1,
      rejectionReasons: []
    });
    expect(response.body.comparison).toEqual({
      current: expect.objectContaining({ dataInicio: '2026-01-01', dataFim: '2026-01-31', total: 1, approved: 1, resolvida: 1, resolutionRate: 100 }),
      previous: expect.objectContaining({ dataInicio: '2025-12-01', dataFim: '2025-12-31', total: 1, approved: 1, aberta: 1, resolutionRate: 0 }),
      changes: {
        totalPercent: 0,
        approvedPercent: 0,
        resolvedPercent: null,
        rejectedPercent: 0,
        resolutionRatePoints: 100
      }
    });
  });
  test('filtros afetam os totais e entradas inválidas são rejeitadas', async () => {
    expect((await get('/boards/analytics', analyst, { categoria: 'Inexistente' })).body.summary.total).toBe(0);
    const neighborhood = await get('/boards/analytics', analyst, { bairro: 'Granja Viana' });
    expect(neighborhood.body.summary.total).toBe(1);
    expect(neighborhood.body.filters.bairro).toBe('Granja Viana');
    for (const query of [{ page: 'abc' }, { limit: 0 }, { limit: 100 }, { column: 'qualquer' }, { categoria: ['a', 'b'] }, { bairro: ['a', 'b'] }, { dataInicio: '20/01/2026' }, { dataFim: '2026-02-30' }, { dataInicio: '2026-02-01', dataFim: '2026-01-01' }]) {
      expect((await get('/boards/mine', citizen, query)).status).toBe(400);
    }
  });
  test('exporta XLSX formatado com os mesmos filtros e exige permissão específica', async () => {
    expect((await get('/boards/analytics/export', citizen)).status).toBe(403);
    expect(await BoardExportHistory.count()).toBe(0);
    const response = await request(app)
      .get('/boards/analytics/export')
      .set('Authorization', `Bearer ${analyst.token}`)
      .query({ dataInicio: '2026-01-01', dataFim: '2026-01-31' })
      .buffer(true)
      .parse(binaryParser);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(response.headers['content-disposition']).toMatch(/reporta-cotia-denuncias-\d{4}-\d{2}-\d{2}\.xlsx/);
    expect(response.headers['x-total-count']).toBe('1');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(response.body);
    const worksheet = workbook.getWorksheet('Denúncias');
    expect(worksheet.rowCount).toBe(2);
    expect(worksheet.getRow(1).values.slice(1, 5)).toEqual(['ID', 'Título', 'Categoria', 'Situação']);
    expect(worksheet.getCell('B2').value).toBe('Minha resolvida');
    expect(worksheet.getCell('G1').value).toBe('Bairro');
    expect(worksheet.getCell('G2').value).toBe('Granja Viana');
    expect(worksheet.getCell('H2').value).toEqual(new Date('2026-01-15T09:00:00.000Z'));
    expect(worksheet.getCell('H2').numFmt).toBe('dd/mm/yyyy hh:mm');
    expect(worksheet.getColumn(2).width).toBe(38);
    expect(worksheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(JSON.stringify(worksheet.getSheetValues())).not.toContain('Minha aberta 0');
    expect(JSON.stringify(worksheet.getSheetValues())).not.toContain('Texto reservado para censura');
    const audit = await BoardExportHistory.findOne();
    expect(audit).toMatchObject({
      userId: analyst.id,
      format: 'xlsx',
      recordCount: 1
    });
    expect(audit.filters).toEqual({
      categoria: null,
      setorResponsavel: null,
      bairro: null,
      dataInicio: '2026-01-01',
      dataFim: '2026-01-31'
    });
  });
  test('consulta a auditoria somente com permissão administrativa e pagina os resultados', async () => {
    expect((await request(app).get('/boards/analytics/export-history')).status).toBe(401);
    expect((await get('/boards/analytics/export-history', analyst)).status).toBe(403);
    const response = await get('/boards/analytics/export-history', auditor, { page: 1, limit: 10, sort: 'oldest' });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ total: 1, page: 1, limit: 10, totalPages: 1 });
    expect(response.body.data[0]).toMatchObject({
      user: { id: analyst.id, username: 'board-analyst' },
      format: 'xlsx',
      recordCount: 1,
      filters: { dataInicio: '2026-01-01', dataFim: '2026-01-31' }
    });
    expect(response.body.data[0]).not.toHaveProperty('content');
    expect((await get('/boards/analytics/export-history', auditor, { sort: 'invalid' })).status).toBe(400);
  });
});
