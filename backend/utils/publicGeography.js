// Representation only: never modify persisted coordinates or authorization.
const PUBLIC_GEOGRAPHY_PRECISION = Object.freeze({ PUBLIC_INFRASTRUCTURE: 4, SENSITIVE: 2, DEFAULT: 2 });
const PUBLIC_GEOGRAPHY_PRIVACY = Object.freeze({ coordinatePrecision: PUBLIC_GEOGRAPHY_PRECISION.DEFAULT, approximate: true });
const { verificationCurrent, stripLocationAudit } = require('./locationDisclosure');

function publicCoordinatePrecision(report) {
  return report?.status === 'aprovada' && verificationCurrent(report)
    ? PUBLIC_GEOGRAPHY_PRECISION.PUBLIC_INFRASTRUCTURE : PUBLIC_GEOGRAPHY_PRECISION.DEFAULT;
}

function roundCoordinates(latitude, longitude, precision) {
  if (![PUBLIC_GEOGRAPHY_PRECISION.DEFAULT, PUBLIC_GEOGRAPHY_PRECISION.PUBLIC_INFRASTRUCTURE].includes(precision)) throw new TypeError('Unsupported public coordinate precision');
  if ([latitude, longitude].some(value => !['number', 'string'].includes(typeof value)
    || (typeof value === 'string' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())))) return { latitude: null, longitude: null };
  const lat = Number(latitude), lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { latitude: null, longitude: null };
  const factor = 10 ** precision;
  return { latitude: Math.round(lat * factor) / factor, longitude: Math.round(lon * factor) / factor };
}
function approximateCoordinates(latitude, longitude, report) {
  return roundCoordinates(latitude, longitude, publicCoordinatePrecision(report));
}
function publicLocation(report) {
  const locationPrecision = publicCoordinatePrecision(report);
  return { ...roundCoordinates(report.latitude, report.longitude, locationPrecision), locationApproximate: true, locationPrecision };
}
function publicIndividualPrivacy(reports) {
  return { ...PUBLIC_GEOGRAPHY_PRIVACY, coordinatePrecision: Math.max(PUBLIC_GEOGRAPHY_PRECISION.DEFAULT, ...reports.map(publicCoordinatePrecision)) };
}
function publicReport(record) {
  const value = record?.get ? record.get({ plain: true }) : { ...record };
  delete value.tituloOriginal;
  delete value.descricaoOriginal;
  delete value.motivoRejeicao;
  return { ...stripLocationAudit(value), ...('latitude' in value || 'longitude' in value ? publicLocation(value) : { locationPrecision: publicCoordinatePrecision(value) }),
    localizacao: 'Cotia — localização aproximada', bairro: '', locationApproximate: true };
}
function publicResults(result) {
  if (Array.isArray(result)) return result.filter(item => item.status === 'aprovada').map(publicReport);
  return { ...result, data: result.data.filter(item => item.status === 'aprovada').map(publicReport) };
}
const publicMapTitle = value => (typeof value === 'string' ? value.replace(/\d+/g, '').trim() : '') || 'Ocorrência pública';
function publicBreakdown(value = {}) {
  const regions = new Map();
  for (const item of value.neighborhoods || []) {
    const label = /\d|\b(?:rua|avenida|casa|apto|apartamento|lote|bloco|latitude|longitude)\b/i.test(item.label)
      ? 'Região não divulgada' : item.label;
    regions.set(label, (regions.get(label) || 0) + item.total);
  }
  return { ...value, neighborhoods: [...regions].map(([label, total]) => ({ label, total })) };
}
module.exports = { PUBLIC_GEOGRAPHY_PRECISION, PUBLIC_GEOGRAPHY_PRIVACY, publicCoordinatePrecision, roundCoordinates, approximateCoordinates, publicLocation, publicIndividualPrivacy, publicReport, publicResults, publicMapTitle, publicBreakdown };
