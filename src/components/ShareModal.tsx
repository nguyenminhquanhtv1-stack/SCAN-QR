import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Link2, Smartphone, UserPlus, Users, X, Trash2 } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { InviteRole, JoinCode, MemberRole, Workspace, WorkspaceMember } from '../types';
import {
  createJoinCode,
  loadWorkspaceMembers,
  removeWorkspaceMember,
  revokeJoinCode,
} from '../lib/firestoreService';

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
  user: User;
  workspace: Workspace;
  role: MemberRole;
  onJoined: (wsId: string) => Promise<void>;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  open,
  onClose,
  user,
  workspace,
  role,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [activeCode, setActiveCode] = useState<JoinCode | null>(null);
  const [inviteRole, setInviteRole] = useState<InviteRole>('editor');
  const [creatingCode, setCreatingCode] = useState(false);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const shareUrl = `${window.location.origin}${window.location.pathname}?ws=${encodeURIComponent(workspace.id)}`;

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    void QRCode.toDataURL(shareUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));

    if (role === 'owner') {
      void loadWorkspaceMembers(workspace.id)
        .then(setMembers)
        .catch(() => setMembers([]));
    }
  }, [open, shareUrl, role, workspace.id]);

  if (!open) return null;

  const copyText = async (text: string, kind: 'link' | 'code') => {
    try {
      await navigator.clipboard.writeText(text);
      if (kind === 'link') {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1800);
      } else {
        setCopiedCode(true);
        window.setTimeout(() => setCopiedCode(false), 1800);
      }
    } catch {
      setErrorMsg('Không thể sao chép tự động. Hãy chọn và copy thủ công.');
    }
  };

  const handleGenerateCode = async () => {
    setCreatingCode(true);
    setErrorMsg('');
    try {
      const code = await createJoinCode(user, workspace, inviteRole);
      setActiveCode(code);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tạo mã mời.');
    } finally {
      setCreatingCode(false);
    }
  };

  const handleRevokeCode = async () => {
    if (!activeCode) return;
    try {
      await revokeJoinCode(activeCode.code);
      setActiveCode(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể vô hiệu hóa mã mời.');
    }
  };

  const handleRemoveMember = async (memberUid: string) => {
    try {
      await removeWorkspaceMember(workspace.id, memberUid);
      setMembers((prev) => prev.filter((m) => m.userId !== memberUid));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể xóa thành viên.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg max-h-[90vh] rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Smartphone className="w-5 h-5 text-[#0B5D6B] shrink-0" />
            <h3 className="text-base font-semibold text-slate-900 truncate">
              Mở trên điện thoại &amp; chia sẻ
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-6">
          {errorMsg && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{errorMsg}</p>
          )}

          {/* Direct Phone QR & Link */}
          <div className="text-center space-y-3">
            {qrDataUrl && (
              <div className="inline-block p-3 bg-white border border-slate-200 rounded-2xl">
                <img src={qrDataUrl} alt="Mã QR mở ứng dụng trên điện thoại" className="w-44 h-44" />
              </div>
            )}
            <p className="text-xs text-slate-600 max-w-sm mx-auto leading-relaxed">
              Dùng camera điện thoại quét mã QR này để mở ngay đợt kiểm kê <strong>{workspace.name}</strong>. Đăng nhập cùng tài khoản Google để đồng bộ trực tiếp.
            </p>
            <div className="flex gap-2">
              <div className="flex-1 flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl min-w-0">
                <Link2 className="w-4 h-4 text-slate-400 shrink-0" />
                <span className="text-xs font-mono text-slate-700 truncate">{shareUrl}</span>
              </div>
              <button
                type="button"
                onClick={() => void copyText(shareUrl, 'link')}
                className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedLink ? 'Đã chép' : 'Sao chép'}
              </button>
            </div>
          </div>

          {/* Invite collaborators via code (Owner only) */}
          {role === 'owner' && (
            <div className="pt-5 border-t border-slate-200 space-y-3">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-slate-600" />
                <h4 className="text-sm font-semibold text-slate-900">Mời nhân viên dùng tài khoản Google khác</h4>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Tạo mã mời để đồng nghiệp nhập trong mục "Tham gia bằng mã mời" và cùng quét mã vào đợt kiểm kê này.
              </p>

              {!activeCode ? (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as InviteRole)}
                    className="min-h-[40px] px-3 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    <option value="editor">Quyền quét &amp; sửa</option>
                    <option value="viewer">Chỉ xem</option>
                  </select>
                  <button
                    type="button"
                    disabled={creatingCode}
                    onClick={() => void handleGenerateCode()}
                    className="min-h-[40px] px-4 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                  >
                    {creatingCode ? 'Đang tạo...' : 'Tạo mã mời mới'}
                  </button>
                </div>
              ) : (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
                  <div>
                    <span className="text-xs text-slate-500 block">
                      Mã mời ({activeCode.role === 'editor' ? 'Quyền quét & sửa' : 'Chỉ xem'})
                    </span>
                    <span className="text-lg font-mono font-semibold tracking-wider text-slate-900">
                      {activeCode.code}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void copyText(activeCode.code, 'code')}
                      className="min-h-[38px] px-3 rounded-lg bg-slate-900 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedCode ? 'Đã chép' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRevokeCode()}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-600 hover:bg-white cursor-pointer"
                    >
                      Hủy mã
                    </button>
                  </div>
                </div>
              )}

              {members.length > 0 && (
                <div className="pt-2 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <Users className="w-3.5 h-3.5" />
                    <span>Thành viên đã tham gia ({members.length})</span>
                  </div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {members.map((m) => (
                      <div key={m.userId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-800 truncate">{m.displayName || 'Thành viên'}</p>
                          <p className="text-slate-500">
                            {m.role === 'editor' ? 'Quét & sửa' : 'Chỉ xem'} · Mã {m.inviteCode}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRemoveMember(m.userId)}
                          className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Gỡ thành viên"
                          aria-label="Gỡ thành viên"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
