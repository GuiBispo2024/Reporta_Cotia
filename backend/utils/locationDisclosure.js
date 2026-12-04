const { createHash } = require('crypto');
const LOCATION_DISCLOSURE_STATUS = Object.freeze({ PROTECTED: 'protected', PUBLIC_VERIFIED: 'public_verified' });
const ADMIN_LOCATION_FIELDS = Object.freeze(['locationDisclosureStatus', 'locationVerification', 'locationDisclosure', 'locationReviewToken', 'locationPrecision', 'locationApproximate']);
const text = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR') : '';
function coordinates(report) {
  const values = [report?.latitude, report?.longitude];
  if (values.some(value => !['number', 'string'].includes(typeof value) || (typeof value === 'string' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())))) return null;
  const [latitude, longitude] = values.map(Number);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude: latitude.toFixed(7), longitude: longitude.toFixed(7) };
}
function locationSnapshot(report) {
  return { coordinates: coordinates(report), address: text(report?.localizacao), neighborhood: text(report?.bairro), category: text(report?.categoria), title: text(report?.titulo), description: text(report?.descricao) };
}
function locationFingerprint(report) {
  return createHash('sha256').update(JSON.stringify(locationSnapshot(report))).digest('hex');
}
function verificationCurrent(report) {
  let verification = report?.locationVerification;
  // SQLite raw projections return JSON text; PostgreSQL normally returns an object.
  if (typeof verification === 'string') { try { verification = JSON.parse(verification); } catch { return false; } }
  return report?.locationDisclosureStatus === LOCATION_DISCLOSURE_STATUS.PUBLIC_VERIFIED && !!coordinates(report)
    && verification && Number.isSafeInteger(verification.moderatorId) && verification.moderatorId > 0
    && typeof verification.verifiedAt === 'string' && Number.isFinite(Date.parse(verification.verifiedAt))
    && verification.fingerprint === locationFingerprint(report);
}
function stripLocationAudit(record) {
  const value = record?.get ? record.get({ plain: true }) : { ...record };
  for (const key of ADMIN_LOCATION_FIELDS) delete value[key];
  return value;
}
module.exports = { LOCATION_DISCLOSURE_STATUS, ADMIN_LOCATION_FIELDS, coordinates, locationSnapshot, locationFingerprint, verificationCurrent, stripLocationAudit };
