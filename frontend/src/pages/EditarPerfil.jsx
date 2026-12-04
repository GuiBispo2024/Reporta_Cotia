import { useId } from 'react';
import { acceptSession } from '../services/sessionManager';
import { useState, useContext } from "react";
import { AuthContext } from "../context/authContext";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";
import { useNavigate } from "react-router-dom";
import userService from "../services/userService";
import UserAvatar from '../components/UserAvatar';
import { friendlyError } from '../utils/errorMessage';
import AvatarCropper from '../components/AvatarCropper';
import ManagedImage from '../components/ManagedImage';
import { getPrimaryRoleLabel } from '../utils/accessControl';

export default function EditarPerfil() {
  const accessibilityId = useId();
  const { user, setUser, setToken } = useContext(AuthContext);
  const navigate = useNavigate();
  const [form, setForm] = useState({ username: user?.username || "", email: user?.email || "", senhaAtual: "", novaSenha: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [avatar, setAvatar] = useState(null);
  const [avatarPreview, setAvatarPreview] = useState(user?.avatarUrl || "");
  const [avatarToCrop, setAvatarToCrop] = useState(null);
  const [showAvatarActions, setShowAvatarActions] = useState(false);

  const escolherAvatar = e => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) return setError('Selecione um arquivo de imagem.');
    if (file.size > 5 * 1024 * 1024) return setError('A foto deve ter no máximo 5 MB.');
    setError('');
    setAvatarToCrop(file);
    e.target.value = '';
  };

  const aplicarRecorte = file => {
    if (avatar && avatarPreview) URL.revokeObjectURL(avatarPreview);
    setAvatar(file);
    setAvatarPreview(URL.createObjectURL(file));
    setAvatarToCrop(null);
    setShowAvatarActions(false);
  };

  const removerAvatar = async () => {
    if (avatar) {
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      setAvatar(null);
      setAvatarPreview(user?.avatarUrl || '');
      setShowAvatarActions(false);
      return;
    }
    if (!user?.avatarUrl) return;
    try {
      setLoading(true);
      setError('');
      const result = await userService.removeAvatar();
      setUser(currentUser => ({ ...currentUser, ...result.user }));
      setAvatarPreview('');
      setShowAvatarActions(false);
    } catch (err) {
      setError(friendlyError(err, 'Não foi possível remover a foto de perfil. Tente novamente.'));
    } finally { setLoading(false); }
  };

  const submit = async e => {
    e.preventDefault();
    try {
      setLoading(true);
      setError("");
      const profileResult = await userService.update(form);
      let updatedUser = profileResult.user;
      if (profileResult.token) { acceptSession(profileResult); setToken(profileResult.token); }
      if (avatar) {
        const avatarResult = await userService.updateAvatar(avatar);
        updatedUser = { ...updatedUser, ...avatarResult.user };
      }
      setUser(currentUser => ({ ...currentUser, ...updatedUser }));
      navigate("/perfil");
    } catch (err) {
      setError(friendlyError(err, "Não foi possível atualizar seu perfil. Seus dados foram mantidos; revise os campos e tente novamente."));
    } finally { setLoading(false); }
  };

  return <div className="rc-page">
    <Navbar />
    <main tabIndex={-1} id="main-content" className="container py-4 flex-grow-1">
      <div className="rc-profile-layout">
        <aside className="rc-profile-summary">
          {avatarPreview ? <div className="rc-profile-avatar-control">
            <button type="button" className="rc-profile-avatar-button" onClick={() => setShowAvatarActions(value => !value)} aria-expanded={showAvatarActions} aria-label="Abrir opções da foto de perfil">
              <ManagedImage className="rc-profile-avatar rc-avatar-image" src={avatarPreview} alt="Prévia da foto do perfil" onError={() => setAvatarPreview('')} />
              <span><i aria-hidden="true" className="bi bi-pencil-fill" /></span>
            </button>
            {showAvatarActions && <div className="rc-profile-avatar-actions"><label className="btn btn-light btn-sm"><i aria-hidden="true" className="bi bi-camera me-2" />Alterar foto<input type="file" accept="image/*" onChange={escolherAvatar} /></label><button type="button" className="btn btn-light btn-sm" disabled={loading} onClick={removerAvatar}><i aria-hidden="true" className="bi bi-trash me-2" />Remover foto</button></div>}
          </div> : <UserAvatar user={user} className="rc-profile-avatar" />}
          <h2>{user?.username}</h2>
          <p>{user?.email}</p>
          <span className="badge bg-light text-dark">{getPrimaryRoleLabel(user)}</span>
          <button className="btn btn-outline-light mt-4" onClick={() => navigate("/perfil")}><i aria-hidden="true" className="bi bi-arrow-left me-2" />Voltar ao perfil</button>
          {!avatarPreview && <label className="btn btn-light btn-sm mt-3 rc-avatar-upload"><i aria-hidden="true" className="bi bi-camera me-2" />Adicionar foto<input type="file" accept="image/*" onChange={escolherAvatar} /></label>}
        </aside>
        <section className="rc-profile-form">
          <span className="rc-eyebrow">MINHA CONTA</span><h1>Editar perfil</h1><p className="text-muted mb-4">Atualize seus dados pessoais ou altere sua senha.</p>
          {error && <div role="alert" className="alert alert-danger">{error}</div>}
          <form onSubmit={submit}>
            <div className="row g-3">
              <div className="col-md-6"><label htmlFor={`${accessibilityId}-field-1`} className="form-label fw-semibold">Nome de usuário</label><input id={`${accessibilityId}-field-1`} className="form-control form-control-lg" name="username" value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} required /></div>
              <div className="col-md-6"><label htmlFor={`${accessibilityId}-field-2`} className="form-label fw-semibold">E-mail</label><input id={`${accessibilityId}-field-2`} type="email" className="form-control form-control-lg" name="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} required /></div>
            </div>
              <div className="rc-password-section"><h5><i aria-hidden="true" className="bi bi-shield-lock me-2" />Confirmar alterações de acesso</h5><p>Para alterar e-mail ou senha, informe a senha atual. Preencha a nova senha somente se quiser trocá-la.</p>
              <div className="row g-3"><div className="col-md-6"><label htmlFor={`${accessibilityId}-field-3`} className="form-label fw-semibold">Senha atual</label><input id={`${accessibilityId}-field-3`} type="password" className="form-control" value={form.senhaAtual} onChange={e => setForm({ ...form, senhaAtual: e.target.value })} /></div><div className="col-md-6"><label htmlFor={`${accessibilityId}-field-4`} className="form-label fw-semibold">Nova senha</label><input id={`${accessibilityId}-field-4`} type="password" className="form-control" value={form.novaSenha} onChange={e => setForm({ ...form, novaSenha: e.target.value })} /></div></div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4"><button type="button" className="btn btn-outline-secondary" onClick={() => navigate("/perfil")}>Cancelar</button><button className="btn btn-primary px-4" disabled={loading}>{loading ? "Salvando..." : "Salvar alterações"}</button></div>
          </form>
        </section>
      </div>
    </main>
    {avatarToCrop && <AvatarCropper file={avatarToCrop} onConfirm={aplicarRecorte} onCancel={() => setAvatarToCrop(null)} />}
    <Footer />
  </div>;
}
