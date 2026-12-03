const bcrypt = require('bcryptjs')
const UserRepository = require('../repositories/UserRepository')
const { ROLES, ROLE_DESCRIPTIONS } = require('../constants/accessControl')
const { extractUserAccess } = require('../utils/userAccess')
const { deleteImage } = require('../utils/upload')
const AppError = require('../utils/AppError')
const { literal } = require('sequelize')
const { validateAccount } = require('../utils/validateAccount')
const SessionService = require('./SessionService')
const pushLifecycle = require('../notifications/deviceLifecycle')

function serializeAuthenticatedUser(user) {
  if (!user) return null

  const plain = user.get ? user.get({ plain: true }) : user
  const { roles, permissions } = extractUserAccess(plain)
  const {
    password: _password,
    tokenVersion: _tokenVersion,
    roles: _roleAssociations,
    ...safeUser
  } = plain

  return {
    ...safeUser,
    avatarUrl: safeUser.avatarUrl || null,
    roles,
    permissions
  }
}

class UserService {
    
  // Cadastrar usuário
  static async register({ username, email, password, avatarUrl = null }) {
    ;({ username, email } = validateAccount({ username, email, password }))
    const existingEmail = await UserRepository.findByEmail(email)
    if (existingEmail) throw new Error('E-mail já cadastrado.')
    const existingUsername =  await UserRepository.findByUsername(username)
    if (existingUsername) throw new Error('Nome de usuário já cadastrado.')

    const hashed = await bcrypt.hash(password, 10)
    const created = await UserRepository.createWithRoles(
      { username, email, password: hashed, avatarUrl },
      [ROLES.CITIZEN],
      ROLE_DESCRIPTIONS
    )
    const plain = created.get ? created.get({ plain: true }) : created
    const { password: _password, tokenVersion: _tokenVersion, ...safeUser } = plain
    return safeUser
  }

  // Login
  static async login({ email, password }, client = 'mobile') {
    if (typeof password !== 'string' || !password) throw new AppError('E-mail ou senha inválidos.', 401, 'INVALID_CREDENTIALS')
    const user = await UserRepository.findByEmail(typeof email === 'string' ? email.trim().toLowerCase() : '')
    if (!user) throw new AppError('E-mail ou senha inválidos.', 401, 'INVALID_CREDENTIALS')

    const valid = await bcrypt.compare(password, user.password)
    if (!valid) throw new AppError('E-mail ou senha inválidos.', 401, 'INVALID_CREDENTIALS')
    const userWithAccess = await UserRepository.findByIdWithAccess(user.id)

    return {
      message: 'Login bem-sucedido',
      ...await SessionService.create(userWithAccess, client),
      user: serializeAuthenticatedUser(userWithAccess)
    }
  }

  // Listar todos
  static async getAll() {
    return UserRepository.findAll()
  }

  //Lista todos os usuários com a contagem de denúncias feitas por cada um
  static async getAllWithDenunciaCount(isAdm = false, options = {}) {
    return UserRepository.findAllUsersWithDenuniaCount(isAdm, options);
  }

  // Buscar um usuário
  static async getById(id) {
    const user = await UserRepository.findPublicById(id)
    if (!user) throw new Error('Usuário não encontrado.')
    return user
  }

  static async getMe(id) {
    const user = await UserRepository.findByIdWithAccess(id)
    if (!user) throw new Error('Usuário não encontrado.')
    return serializeAuthenticatedUser(user)
  }

  static async getAvailableRoles() {
    const roles = await UserRepository.findRolesWithPermissions()
    return roles.map(role => {
      const plain = role.get ? role.get({ plain: true }) : role
      return {
        name: plain.name,
        description: plain.description,
        permissions: (plain.permissions || []).map(permission => ({
          key: permission.key,
          description: permission.description
        }))
      }
    })
  }

  static async getRoleHistory({ page, limit, sort = 'newest' } = {}) {
    const normalizedPage = Math.max(Number.parseInt(page || '1', 10) || 1, 1)
    const normalizedLimit = Math.min(Math.max(Number.parseInt(limit || '20', 10) || 20, 1), 50)
    const normalizedSort = String(sort).trim().toLowerCase()
    if (!['newest', 'oldest'].includes(normalizedSort)) {
      throw new AppError('Selecione uma ordenação válida para o histórico.', 400, 'INVALID_HISTORY_SORT')
    }

    return UserRepository.findRoleHistory({
      page: normalizedPage,
      limit: normalizedLimit,
      sort: normalizedSort
    })
  }

  static async updateRoles(targetUserId, requestedRoles, requesterId) {
    if (!Array.isArray(requestedRoles)) {
      throw new AppError('Informe os perfis do usuário em uma lista.', 400, 'INVALID_ROLES')
    }

    const validRoles = Object.values(ROLES)
    const normalizedRoles = [...new Set(requestedRoles.map(role => String(role).trim().toUpperCase()))]
    const invalidRoles = normalizedRoles.filter(role => !validRoles.includes(role))
    if (invalidRoles.length) {
      throw new AppError(`Perfil inválido: ${invalidRoles.join(', ')}.`, 400, 'INVALID_ROLES')
    }
    if (!normalizedRoles.includes(ROLES.CITIZEN)) normalizedRoles.unshift(ROLES.CITIZEN)

    const roleUpdate = await UserRepository.replaceRoles(targetUserId, normalizedRoles, requesterId)
    if (roleUpdate?.status === 'self_admin_demotion') {
      throw new AppError('Você não pode remover o perfil de administrador da própria conta.', 403, 'SELF_ADMIN_DEMOTION')
    }
    if (roleUpdate?.status === 'last_admin') {
      throw new AppError('Não é permitido remover o último administrador da plataforma.', 409, 'LAST_ADMIN_REQUIRED')
    }
    if (roleUpdate?.status === 'not_found') {
      throw new AppError('Usuário não encontrado.', 404, 'USER_NOT_FOUND')
    }
    const updatedUser = await UserRepository.findByIdWithAccess(targetUserId)
    const plain = updatedUser.get ? updatedUser.get({ plain: true }) : updatedUser
    const { roles, permissions } = extractUserAccess(plain)

    return {
      message: 'Perfis do usuário atualizados com sucesso.',
      user: {
        id: plain.id,
        username: plain.username,
        email: plain.email,
        avatarUrl: plain.avatarUrl || null,
        roles,
        permissions
      }
    }
  }

  // Atualizar
  static async update(data,userIdToken, sessionId, client = 'mobile') {
    const userDb = await UserRepository.findById(userIdToken);
    if (!userDb) throw new Error("Usuário não encontrado.");
    const updates = validateAccount(data, { partial: true });
    if (typeof data.username === 'string' && data.username.trim()) updates.username = data.username.trim();
    if (typeof data.email === 'string' && data.email.trim()) updates.email = data.email.trim().toLowerCase();

    const changingEmail = updates.email && updates.email !== userDb.email;
    const changingPassword = Boolean(data.novaSenha);
    if (changingEmail || changingPassword || data.senhaAtual) {
      if (typeof data.senhaAtual !== 'string' || !data.senhaAtual) {
        throw new AppError('Informe a senha atual para alterar e-mail ou senha.', 400, 'REAUTH_REQUIRED');
      }
      if (!await bcrypt.compare(data.senhaAtual, userDb.password)) throw new AppError('Senha atual incorreta.', 400, 'INVALID_PASSWORD');
      if (changingPassword) {
        if (typeof data.novaSenha !== 'string' || data.novaSenha.length < 6) throw new AppError('A nova senha deve ter pelo menos 6 caracteres.', 400, 'VALIDATION_ERROR');
        updates.password = await bcrypt.hash(data.novaSenha, 10);
      }
      if (changingEmail || changingPassword) updates.tokenVersion = literal('"tokenVersion" + 1');
    }

    const [rowsUpdate] = await UserRepository.update(userIdToken, updates);
    if (!rowsUpdate) throw new Error("Usuário não encontrado.");
    if (changingEmail || changingPassword) await pushLifecycle.disable({ userId: userIdToken });

    // Busca usuário atualizado
    const updatedUser = await UserRepository.findByIdWithAccess(userIdToken);

    // Um access token sozinho não pode obter uma nova credencial de renovação.
    let session = {};
    if (changingEmail || changingPassword) {
      await SessionService.revoke(sessionId);
      session = await SessionService.create(updatedUser, client);
    }

    return { 
      message: "Usuário atualizado com sucesso", 
      user: serializeAuthenticatedUser(updatedUser),
      ...session
    };
  }

  static async updateAvatar(userId, avatarUrl) {
    const user = await UserRepository.findById(userId)
    if (!user) throw new Error('Usuário não encontrado.')
    await UserRepository.update(userId, { avatarUrl })
    if (user.avatarUrl && user.avatarUrl !== avatarUrl) await deleteImage(user.avatarUrl).catch(() => {})
    const updatedUser = await UserRepository.findByIdWithAccess(userId)
    return { message: 'Foto de perfil atualizada com sucesso.', user: serializeAuthenticatedUser(updatedUser) }
  }

  static async removeAvatar(userId) {
    const user = await UserRepository.findById(userId)
    if (!user) throw new Error('Usuário não encontrado.')
    await UserRepository.update(userId, { avatarUrl: null })
    if (user.avatarUrl) await deleteImage(user.avatarUrl).catch(() => {})
    const updatedUser = await UserRepository.findByIdWithAccess(userId)
    return { message: 'Foto de perfil removida com sucesso.', user: serializeAuthenticatedUser(updatedUser) }
  }

  // Logout (invalidação simbólica)
  static async logout(userId) {
    const user = await UserRepository.findById(userId)
    if (!user) throw new Error('Usuário não encontrado.')
    await UserRepository.update(userId, { tokenVersion: literal('"tokenVersion" + 1') })
    await pushLifecycle.disable({ userId })
    return { message: 'Logout realizado com sucesso' }
  }

  // Deletar
  static async delete(userIdToken, senhaAtual) {
    const user = await UserRepository.findById(userIdToken)
    if (!user) throw new AppError('Usuário não encontrado.', 404, 'USER_NOT_FOUND')
    if (!senhaAtual || !(await bcrypt.compare(senhaAtual, user.password))) {
      throw new AppError('A senha atual está incorreta. Revise-a antes de excluir sua conta.', 400, 'INVALID_CURRENT_PASSWORD')
    }

    const deletion = await UserRepository.deletePreservingLastAdmin(userIdToken)
    if (deletion.status === 'last_admin') {
      throw new AppError(
        'Esta é a única conta administradora. Promova outro usuário antes de excluir sua conta.',
        409,
        'LAST_ADMIN_REQUIRED'
      )
    }
    if (deletion.status === 'not_found') {
      throw new AppError('Usuário não encontrado.', 404, 'USER_NOT_FOUND')
    }
    return { message: 'Usuário excluído com sucesso' }
  }
}

module.exports = UserService
