const {sequelize} = require('./db/db')
const User = require('./Reporta_Cotia_Tables/User')
const Denuncia = require('./Reporta_Cotia_Tables/Denuncia')
const Comment = require('./Reporta_Cotia_Tables/Comment')
const Like = require('./Reporta_Cotia_Tables/Like')
const Share = require('./Reporta_Cotia_Tables/Share')
const DenunciaHistorico = require('./Reporta_Cotia_Tables/DenunciaHistorico')
const PasswordResetToken = require('./Reporta_Cotia_Tables/PasswordResetToken')
const PasswordResetHistorico = require('./Reporta_Cotia_Tables/PasswordResetHistorico')
const Role = require('./Reporta_Cotia_Tables/Role')
const Permission = require('./Reporta_Cotia_Tables/Permission')
const UserRole = require('./Reporta_Cotia_Tables/UserRole')
const RolePermission = require('./Reporta_Cotia_Tables/RolePermission')
const UserRoleHistory = require('./Reporta_Cotia_Tables/UserRoleHistory')
const BoardExportHistory = require('./Reporta_Cotia_Tables/BoardExportHistory')
const analytics = require('./Reporta_Cotia_Tables/Analytics')
const AuthSession = require('./Reporta_Cotia_Tables/AuthSession')
const SessionRefreshToken = require('./Reporta_Cotia_Tables/SessionRefreshToken')
const ReportSubmission = require('./Reporta_Cotia_Tables/ReportSubmission')
const notifications = require('./Reporta_Cotia_Tables/Notifications')
const { PushPreference, PushDevice, NotificationEvent, NotificationDelivery } = notifications
User.hasOne(PushPreference, { foreignKey: 'userId', onDelete: 'CASCADE' })
PushPreference.belongsTo(User, { foreignKey: 'userId' })
User.hasMany(PushDevice, { foreignKey: 'userId', onDelete: 'CASCADE' })
PushDevice.belongsTo(User, { foreignKey: 'userId' })
AuthSession.hasMany(PushDevice, { foreignKey: 'sessionId', onDelete: 'SET NULL' })
PushDevice.belongsTo(AuthSession, { foreignKey: 'sessionId', onDelete: 'SET NULL' })
User.hasMany(NotificationEvent, { foreignKey: 'userId', onDelete: 'CASCADE' })
NotificationEvent.belongsTo(User, { foreignKey: 'userId' })
Denuncia.hasMany(NotificationEvent, { foreignKey: 'denunciaId', onDelete: 'CASCADE' })
NotificationEvent.belongsTo(Denuncia, { foreignKey: 'denunciaId' })
DenunciaHistorico.hasOne(NotificationEvent, { foreignKey: 'historyId', onDelete: 'SET NULL' })
NotificationEvent.belongsTo(DenunciaHistorico, { foreignKey: 'historyId' })
NotificationEvent.hasMany(NotificationDelivery, { foreignKey: 'notificationEventId', onDelete: 'CASCADE' })
NotificationDelivery.belongsTo(NotificationEvent, { foreignKey: 'notificationEventId' })
PushDevice.hasMany(NotificationDelivery, { foreignKey: 'pushDeviceId', onDelete: 'SET NULL' })
NotificationDelivery.belongsTo(PushDevice, { foreignKey: 'pushDeviceId' })
User.hasMany(ReportSubmission, { foreignKey: 'userId', onDelete: 'CASCADE' })
ReportSubmission.belongsTo(User, { foreignKey: 'userId' })
Denuncia.hasMany(ReportSubmission, { foreignKey: 'denunciaId', onDelete: 'SET NULL' })
ReportSubmission.belongsTo(Denuncia, { foreignKey: 'denunciaId' })
User.hasMany(AuthSession, { foreignKey: 'userId', onDelete: 'CASCADE' })
AuthSession.belongsTo(User, { foreignKey: 'userId' })
AuthSession.hasMany(SessionRefreshToken, { foreignKey: 'sessionId', onDelete: 'CASCADE' })
SessionRefreshToken.belongsTo(AuthSession, { foreignKey: 'sessionId' })

//User <-> Denuncia
User.hasMany(Denuncia,{
   foreignKey: 'userId',
   onDelete: 'CASCADE'
})
Denuncia.belongsTo(User,{
    foreignKey: 'userId'
})

Denuncia.hasMany(DenunciaHistorico, { foreignKey: 'denunciaId', onDelete: 'CASCADE' })
DenunciaHistorico.belongsTo(Denuncia, { foreignKey: 'denunciaId' })
User.hasMany(DenunciaHistorico, { foreignKey: 'userId', onDelete: 'SET NULL' })
DenunciaHistorico.belongsTo(User, { foreignKey: 'userId' })

//User <-> Comentário
User.hasMany(Comment,{
    foreignKey: 'userId',
    onDelete: 'CASCADE'
})
Comment.belongsTo(User,{
    foreignKey: 'userId'
})

//Denuncia <-> Comentário
Denuncia.hasMany(Comment,{
    foreignKey: 'denunciaId',
    onDelete: 'CASCADE'
})
Comment.belongsTo(Denuncia,{
    foreignKey:'denunciaId'
})

Comment.hasMany(Comment, { as: 'Replies', foreignKey: 'parentCommentId', onDelete: 'CASCADE' })
Comment.belongsTo(Comment, { as: 'ParentComment', foreignKey: 'parentCommentId' })

User.hasMany(PasswordResetToken, { foreignKey: 'userId', onDelete: 'CASCADE' })
PasswordResetToken.belongsTo(User, { foreignKey: 'userId' })
User.hasMany(PasswordResetHistorico, { foreignKey: 'userId', onDelete: 'SET NULL' })
PasswordResetHistorico.belongsTo(User, { foreignKey: 'userId' })

// Like <-> User
User.hasMany(Like,{ 
    foreignKey: 'userId', 
    onDelete: 'CASCADE' 
})
Like.belongsTo(User,{ 
    foreignKey: 'userId' 
})

// Like <-> Denuncia
Denuncia.hasMany(Like,{ 
    foreignKey: 'denunciaId', 
    onDelete: 'CASCADE' 
})
Like.belongsTo(Denuncia,{ 
    foreignKey: 'denunciaId' 
})

//User <-> Share
User.hasMany(Share,{
    foreignKey: 'userId',
    onDelete: 'CASCADE'
})
Share.belongsTo(User,{
    foreignKey: 'userId'
})

//Denuncia <-> Share
Denuncia.hasMany(Share,{
    foreignKey:'denunciaId',
    onDelete: 'CASCADE'
})
Share.belongsTo(Denuncia,{
    foreignKey: 'denunciaId'
})

// Users can have multiple roles and receive permissions through those roles.
// during the gradual migration to permission-based access control.
User.belongsToMany(Role, {
    through: UserRole,
    foreignKey: 'userId',
    otherKey: 'roleId',
    as: 'roles'
})
Role.belongsToMany(User, {
    through: UserRole,
    foreignKey: 'roleId',
    otherKey: 'userId',
    as: 'users'
})

Role.belongsToMany(Permission, {
    through: RolePermission,
    foreignKey: 'roleId',
    otherKey: 'permissionId',
    as: 'permissions'
})
Permission.belongsToMany(Role, {
    through: RolePermission,
    foreignKey: 'permissionId',
    otherKey: 'roleId',
    as: 'roles'
})

module.exports = {
    sequelize, User, Denuncia, Comment, Like, Share, AuthSession, SessionRefreshToken, ReportSubmission,
    DenunciaHistorico, PasswordResetToken, PasswordResetHistorico,
    Role, Permission, UserRole, RolePermission, UserRoleHistory, BoardExportHistory, ...analytics, ...notifications, ...require('./Queue')
}
