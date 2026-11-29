const { approximateCoordinates, publicReport, publicBreakdown, publicCoordinatePrecision, roundCoordinates, PUBLIC_GEOGRAPHY_PRECISION } = require('../../utils/publicGeography');
const { CATEGORIAS } = require('../../utils/validateDenuncia');

test.each(CATEGORIAS)('categoria real %s não comprova natureza pública do local', categoria => {
  const report = { categoria, localizacao: 'Via pública autorizada', status: 'aprovada', locationPrecision: 4, publicInfrastructure: true, latitude: '-23.6123456', longitude: '-46.9876543' };
  expect(publicCoordinatePrecision(report)).toBe(PUBLIC_GEOGRAPHY_PRECISION.DEFAULT);
  expect(publicReport(report)).toMatchObject({ latitude: -23.61, longitude: -46.99, locationPrecision: 2, locationApproximate: true });
});
test.each(['Categoria desconhecida', '', null])('contexto indeterminado %s conserva proteção', categoria => {
  expect(publicReport({ categoria, localizacao: 'Residência particular', latitude: -23.6123456, longitude: -46.9876543 })).toMatchObject({ locationPrecision: 2, latitude: -23.61 });
});
test('arredondamento matemático de quatro casas está disponível, sem autorizar classificação de uma denúncia', () => {
  expect(roundCoordinates('-23.6123456', '-46.9876543', 4)).toEqual({ latitude: -23.6123, longitude: -46.9877 });
  expect(roundCoordinates(0, 0, 4)).toEqual({ latitude: 0, longitude: 0 });
  expect(roundCoordinates('0.00006', '-0.00006', 4)).toEqual({ latitude: 0.0001, longitude: -0.0001 });
  expect(() => roundCoordinates(1, 2, 7)).toThrow();
  expect(publicCoordinatePrecision({})).toBe(2); // An absent classification must remain protected.
});
test('rótulos de bairros legados contendo endereço/número não contornam a projeção pública', () => {
  expect(publicBreakdown({ neighborhoods: [{ label: 'Casa 55', total: 1 }, { label: 'Rua Privada', total: 2 }, { label: 'Centro', total: 4 }] }).neighborhoods)
    .toEqual([{ label: 'Região não divulgada', total: 3 }, { label: 'Centro', total: 4 }]);
});
test('generaliza coordenadas sem alterar a fonte e retira endereço/censura da projeção', () => {
  const original = { latitude: '-23.612345', longitude: '-46.923456', localizacao: 'Rua Particular 123', bairro: 'Casa 55', tituloOriginal: 'privado', motivoRejeicao: 'privado' };
  const projected = publicReport(original);
  expect(projected).toMatchObject({ latitude: -23.61, longitude: -46.92, localizacao: 'Cotia — localização aproximada', bairro: '', locationApproximate: true });
  expect(JSON.stringify(projected)).not.toMatch(/123|55|privado/);
  expect(original.latitude).toBe('-23.612345');
  expect(approximateCoordinates(0, 0)).toEqual({ latitude: 0, longitude: 0 });
  expect(publicReport({ id: 1 })).not.toHaveProperty('latitude');
});
test.each([[null, 0], ['', 0], ['   ', 0], [true, 1], [{}, 0], [91, 0], [0, 181], [NaN, 0], [0, Infinity], [undefined, undefined], ['0x10', 0], [1, undefined]])('coordenadas inválidas %j não viram pontos públicos', (lat, lon) => {
  expect(approximateCoordinates(lat, lon)).toEqual({ latitude: null, longitude: null });
});
