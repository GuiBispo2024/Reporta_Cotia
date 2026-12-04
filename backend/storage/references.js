const { Op, cast, col, where } = require('sequelize');
const images = require('./images');
const matches = (value, ref) => images.reference(value)?.pathname === ref.pathname;
async function reports(ref) {
  const { Denuncia } = require('../models/rel');
  const needle = ref.key.split('/').pop();
  const candidates = await Denuncia.findAll({ attributes: ['userId', 'status', 'imageUrl', 'imageUrls'], where: { [Op.or]: [
    { imageUrl: { [Op.like]: `%${needle}%` } }, where(cast(col('imageUrls'), 'text'), { [Op.like]: `%${needle}%` })
  ] } });
  return candidates.filter(report => [report.imageUrl, ...(Array.isArray(report.imageUrls) ? report.imageUrls : [])].some(value => matches(value, ref)));
}
async function avatars(ref) {
  const { User } = require('../models/rel');
  const candidates = await User.findAll({ attributes: ['avatarUrl'], where: { avatarUrl: { [Op.like]: `%${ref.key.split('/').pop()}%` } } });
  return candidates.filter(user => matches(user.avatarUrl, ref));
}
async function isReferenced(ref) { return (await reports(ref)).length > 0 || (await avatars(ref)).length > 0; }
module.exports = { reports, avatars, isReferenced };
