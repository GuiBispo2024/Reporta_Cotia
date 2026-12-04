const { sequelize, User, Denuncia } = require('../../models/rel');
const DenunciaService = require('../../services/DenunciaService');
let owner;
beforeAll(async () => {
  if (sequelize.getDialect() !== 'sqlite') throw Error('This suite requires isolated in-memory SQLite');
  await sequelize.sync({ force: true });
  owner = await User.create({ username: 'gps', email: 'gps@example.org', password: 'test-only' });
});
afterAll(() => sequelize.close());
test('criação, recuperação privada, correção e remoção preservam o par de coordenadas', async () => {
  const { denuncia } = await DenunciaService.create({ titulo: 'Buraco', descricao: 'Na rua', localizacao: 'Rua A', latitude: '-23.6123456', longitude: '-46.9876543' }, owner);
  const stored = await Denuncia.findByPk(denuncia.id);
  expect(Number(stored.latitude)).toBeCloseTo(-23.6123456, 7);
  expect(Number(stored.longitude)).toBeCloseTo(-46.9876543, 7);
  const detail = await DenunciaService.buscarPorId(denuncia.id, { id: owner.id });
  expect(Number(detail.latitude)).toBeCloseTo(-23.6123456, 7);
  await stored.update({ status: 'rejeitada' });
  await DenunciaService.atualizar(stored.id, { latitude: 0, longitude: -46.9000001 }, owner.id);
  await stored.reload();
  expect(Number(stored.latitude)).toBe(0);
  expect(Number(stored.longitude)).toBeCloseTo(-46.9000001, 7);
  await stored.update({ status: 'rejeitada' });
  await DenunciaService.atualizar(stored.id, { latitude: '', longitude: '' }, owner.id);
  await stored.reload();
  expect(stored.latitude).toBeNull(); expect(stored.longitude).toBeNull();
});
