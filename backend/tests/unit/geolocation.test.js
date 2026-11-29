const { validateDenuncia } = require('../../utils/validateDenuncia');
const { publicReport } = require('../../utils/publicGeography');
const base = { titulo: 'Buraco', descricao: 'Problema', localizacao: 'Rua A' };
test.each([[0, 0], ['-23.6123456', '-46.9876543'], ['1e-7', '-1e-7'], [-90, 180]])('aceita par %s, %s sem arredondar', (latitude, longitude) => {
  const data = { ...base, latitude, longitude };
  expect(() => validateDenuncia(data)).not.toThrow();
  expect(data.latitude).toBe(latitude);
});
test.each([[91, 0], [0, 181], [NaN, 0], [Infinity, 0], [true, false], [' ', '2'], ['0x10', '2'], [[], 0], [-23, null]])('rejeita par inválido %s, %s', (latitude, longitude) => {
  expect(() => validateDenuncia({ ...base, latitude, longitude })).toThrow();
});
test('legados sem coordenadas são aceitos e edição exige par explícito', () => {
  expect(() => validateDenuncia(base)).not.toThrow();
  expect(() => validateDenuncia({ ...base, latitude: null, longitude: '' })).not.toThrow();
  expect(() => validateDenuncia({ titulo: 'Revisado' }, { partial: true })).not.toThrow();
  expect(() => validateDenuncia({ latitude: null }, { partial: true })).toThrow();
});
test('generalização pública não sobrescreve valores armazenados', () => {
  const stored = { ...base, latitude: '-23.6123456', longitude: '-46.9876543' };
  expect(publicReport(stored)).toMatchObject({ latitude: -23.61, longitude: -46.99, locationApproximate: true });
  expect(stored.latitude).toBe('-23.6123456');
});
