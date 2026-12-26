import React, { useEffect, useState } from 'react';
import {
  Edit3,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
  Layers,
  Check,
  Copy,
  Info,
  Shield,
  Users as UsersIcon,
  Sparkles,
  Eye,
  EyeOff,
  KeyRound,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { resolveEffectiveUserAuthMode } from '../services/offlineAuth';
import { ALL_PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS } from '../services/permissions';
import { PermissionKey, RoleKey, RoleTemplate, User, UserAuthMode } from '../types/pos';

export const UsersPermissionsView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    users,
    currentUser,
    upsertUser,
    deleteUser,
    switchUser,
    roleTemplates,
    addRoleTemplate,
    updateRoleTemplate,
    deleteRoleTemplate,
    resetRoleTemplatesAndUsers,
    isSuperAdmin,
    isBranchManager,
    can,
    notifyToast,
    activeSubTab,
    salesReps,
    storeDrivers,
    upsertStoreDriver,
  } = usePos();

  const canManageUsers = isSuperAdmin || can('users.manage');

  const visibleUsers = users.filter((u) => {
    if (isSuperAdmin) return true;
    if (isBranchManager) return u.branchId === currentBranch.id && u.role !== 'super_admin';
    return u.id === currentUser.id;
  });

  const [activeTab, setActiveTab] = useState<'users' | 'templates'>(() =>
    activeSubTab === 'templates' && isSuperAdmin ? 'templates' : 'users'
  );

  useEffect(() => {
    if (activeSubTab === 'templates' && isSuperAdmin) setActiveTab('templates');
    else if (activeSubTab === 'users') setActiveTab('users');
  }, [activeSubTab, isSuperAdmin]);
  const [showModal, setShowModal] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [permSearch, setPermSearch] = useState('');
  const [permGroupFilter, setPermGroupFilter] = useState<string>('all');
  const [roleFilter, setRoleFilter] = useState<string>('all');

  // Template Modal State
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<{
    id?: string;
    name: string;
    description: string;
    permissions: PermissionKey[];
  } | null>(null);

  const openNewTemplateModal = () => {
    setEditingTemplate({
      name: '',
      description: '',
      permissions: ['pos.sell', 'shift.open', 'shift.close', 'invoice.view'],
    });
    setShowTemplateModal(true);
  };

  const openEditTemplateModal = (tpl: RoleTemplate) => {
    setEditingTemplate({
      id: tpl.id,
      name: tpl.name,
      description: tpl.description,
      permissions: [...tpl.permissions],
    });
    setShowTemplateModal(true);
  };

  const toggleTemplatePermission = (perm: PermissionKey) => {
    if (!editingTemplate) return;
    const current = editingTemplate.permissions;
    const next = current.includes(perm) ? current.filter((p) => p !== perm) : [...current, perm];
    setEditingTemplate({ ...editingTemplate, permissions: next });
  };

  const selectAllTemplatePermissions = () => {
    if (!editingTemplate) return;
    setEditingTemplate({
      ...editingTemplate,
      permissions: ALL_PERMISSIONS.map((p) => p.key),
    });
  };

  const clearAllTemplatePermissions = () => {
    if (!editingTemplate) return;
    setEditingTemplate({
      ...editingTemplate,
      permissions: [],
    });
  };

  const handleSaveTemplate = () => {
    if (!editingTemplate) return;
    if (!editingTemplate.name.trim()) {
      notifyToast('error', 'يرجى كتابة اسم قالب الصلاحيات.');
      return;
    }
    if (editingTemplate.id) {
      updateRoleTemplate(
        editingTemplate.id,
        editingTemplate.name.trim(),
        editingTemplate.description.trim(),
        editingTemplate.permissions
      );
    } else {
      addRoleTemplate(
        editingTemplate.name.trim(),
        editingTemplate.description.trim(),
        editingTemplate.permissions
      );
    }
    setShowTemplateModal(false);
    setEditingTemplate(null);
  };

  const openNewUserModal = () => {
    setEditingUser({
      id: `usr_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      branchId: isSuperAdmin ? branches[0]?.id || 'all' : currentBranch.id,
      name: '',
      email: '',
      role: 'cashier',
      customPermissions: [...ROLE_PERMISSIONS.cashier],
      authMode: 'pin',
      pinCode: String(Math.floor(1000 + Math.random() * 9000)),
      password: '',
      hasPin: false,
      hasPassword: false,
      active: true,
    });
    setShowEditPassword(false);
    setSelectedDriverId('');
    setPermGroupFilter('all');
    setPermSearch('');
    setShowModal(true);
  };

  const openEditUserModal = (u: User) => {
    if (!canManageUsers && !isBranchManager) {
      notifyToast('error', 'غير مصرح لك بتعديل الصلاحيات.');
      return;
    }
    if (!isSuperAdmin && (u.role === 'super_admin' || u.role === 'tenant_admin' || u.branchId !== currentBranch.id)) {
      notifyToast('error', 'غير مصرح لك بتعديل هذا الحساب.');
      return;
    }
    setEditingUser({
      ...structuredClone(u),
      authMode: resolveEffectiveUserAuthMode(u),
      pinCode: '',
      password: '',
      customPermissions: Array.isArray(u.customPermissions) ? [...u.customPermissions] : [...ROLE_PERMISSIONS[u.role]],
    });
    setShowEditPassword(false);
    const linkedDriver = storeDrivers.find((d) => d.tenantId === currentTenant.id && d.userId === u.id);
    setSelectedDriverId(linkedDriver?.id || '');
    setPermGroupFilter('all');
    setPermSearch('');
    setShowModal(true);
  };

  const handleRoleChange = (role: RoleKey) => {
    if (!editingUser) return;
    if (!isSuperAdmin && (role === 'super_admin' || role === 'tenant_admin')) {
      return;
    }
    setEditingUser({
      ...editingUser,
      role,
      branchId:
        role === 'super_admin'
          ? 'all'
          : !isSuperAdmin
          ? currentBranch.id
          : editingUser.branchId === 'all'
          ? branches[0]?.id || currentBranch.id
          : editingUser.branchId,
      customPermissions: [...ROLE_PERMISSIONS[role]],
    });
  };

  const applyTemplateToUser = (tpl: RoleTemplate) => {
    if (!editingUser) return;
    setEditingUser({
      ...editingUser,
      customPermissions: [...tpl.permissions],
    });
    notifyToast('success', `تم تطبيق صلاحيات قالب "${tpl.name}" على المستخدم (${tpl.permissions.length} صلاحية).`);
  };

  const togglePermission = (perm: PermissionKey) => {
    if (!editingUser) return;
    const current = editingUser.customPermissions || [...ROLE_PERMISSIONS[editingUser.role]];
    const next = current.includes(perm) ? current.filter((p) => p !== perm) : [...current, perm];
    setEditingUser({ ...editingUser, customPermissions: next });
  };

  // Group permissions for cleaner presentation
  const permissionGroups = Array.from(new Set(ALL_PERMISSIONS.map((p) => p.group)));

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {activeTab === 'templates'
              ? `قوالب الصلاحيات والأدوار (${roleTemplates.length})`
              : `المستخدمون وحسابات الفروع (${visibleUsers.length})`}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            إنشاء المستخدمين، تخصيص الصلاحيات بدقة، تقييد الدخول بالفروع، وتصميم قوالب الصلاحيات للسوبر أدمن
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => resetRoleTemplatesAndUsers(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors"
              title="إعادة ضبط قوالب النظام ومزامنة صلاحيات كافة المستخدمين مع جميع الميزات الجديدة"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>إعادة ضبط ومزامنة صلاحيات النظام</span>
            </button>
          )}
          {activeTab === 'users' && canManageUsers && (
            <button
              onClick={openNewUserModal}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 transition-colors shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة مستخدم جديد</span>
            </button>
          )}
          {activeTab === 'templates' && isSuperAdmin && (
            <button
              onClick={openNewTemplateModal}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 transition-colors shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء قالب صلاحيات جديد</span>
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: USERS LIST */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-600 dark:text-slate-300">تصفية حسب الدور:</span>
              <select
                aria-label="تصفية المستخدمين حسب الدور"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-semibold"
              >
                <option value="all">جميع الأدوار ({visibleUsers.length})</option>
                {(Object.keys(ROLE_LABELS) as RoleKey[]).map((rk) => {
                  const count = visibleUsers.filter((u) => u.role === rk).length;
                  if (count === 0) return null;
                  return (
                    <option key={rk} value={rk}>
                      {ROLE_LABELS[rk]} ({count})
                    </option>
                  );
                })}
              </select>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              إجمالي الصلاحيات المتاحة بالنظام: <strong className="text-teal-700 dark:text-teal-400 tabular-nums">{ALL_PERMISSIONS.length}</strong> صلاحية
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleUsers
              .filter((u) => roleFilter === 'all' || u.role === roleFilter)
              .map((u) => {
              const branch = u.branchId === 'all' ? null : branches.find((b) => b.id === u.branchId);
              const permCount = Array.isArray(u.customPermissions)
                ? u.customPermissions.length
                : ROLE_PERMISSIONS[u.role].length;
              const isCurrent = u.id === currentUser.id;
              return (
                <div
                  key={u.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-4 text-xs shadow-sm hover:border-slate-300 dark:hover:border-slate-700 transition-all"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                          {u.name} {isCurrent && <span className="text-teal-700 dark:text-teal-400 text-xs">(الحالي)</span>}
                        </div>
                        <div className="text-slate-500 mt-0.5 font-mono-tabular">{u.email}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                          u.active
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {u.active ? 'نشط' : 'معطّل'}
                      </span>
                    </div>

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-slate-600 dark:text-slate-400">
                      <div className="flex items-center justify-between">
                        <span>الدور الوظيفي:</span>
                        <strong className="text-slate-900 dark:text-slate-100">{ROLE_LABELS[u.role]}</strong>
                      </div>
                      {(u.role === 'sales_rep' || u.salesRepId) && (
                        <div className="flex items-center justify-between">
                          <span>بطاقة المندوب المرتبطة:</span>
                          {(() => {
                            const linkedRep = u.salesRepId
                              ? salesReps.find((r) => r.id === u.salesRepId)
                              : salesReps.find((r) => r.name.trim().toLowerCase() === u.name.trim().toLowerCase());
                            return linkedRep ? (
                              <strong className="text-teal-700 dark:text-teal-400">
                                {linkedRep.name} ({linkedRep.code})
                              </strong>
                            ) : (
                              <strong className="text-amber-600 dark:text-amber-400">غير مرتبط بمندوب</strong>
                            );
                          })()}
                        </div>
                      )}
                      {(u.role === 'driver' || storeDrivers.some((d) => d.userId === u.id)) && (
                        <div className="flex items-center justify-between">
                          <span>بطاقة السائق المرتبطة:</span>
                          {(() => {
                            const linkedDrv = storeDrivers.find((d) => d.tenantId === currentTenant.id && d.userId === u.id);
                            return linkedDrv ? (
                              <strong className="text-sky-700 dark:text-sky-400">
                                {linkedDrv.name} ({linkedDrv.phone})
                              </strong>
                            ) : (
                              <strong className="text-amber-600 dark:text-amber-400">غير مرتبط ببطاقة سائق</strong>
                            );
                          })()}
                        </div>
                      )}
                      <div className="flex items-center justify-between">
                        <span>نطاق الفرع:</span>
                        <strong className="flex items-center gap-1 text-slate-900 dark:text-slate-100">
                          {u.branchId !== 'all' && <Lock className="w-3 h-3 text-amber-600" />}
                          {u.branchId === 'all' ? 'جميع الفروع (شامل)' : branch?.name || u.branchId}
                        </strong>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>الصلاحيات المفعّلة:</span>
                        <span className="font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                          {permCount} من {ALL_PERMISSIONS.length}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>طريقة الدخول:</span>
                        {(() => {
                          const mode = resolveEffectiveUserAuthMode(u);
                          const hasPinReady = Boolean(u.hasPin || (u.pinCode && u.pinCode.trim()));
                          const hasPwdReady = Boolean(u.hasPassword || (typeof u.password === 'string' && u.password.length > 0));
                          const label =
                            mode === 'both'
                              ? 'PIN + كلمة مرور'
                              : mode === 'password'
                              ? 'كلمة مرور فقط'
                              : 'رمز PIN فقط';
                          const ready =
                            mode === 'both'
                              ? hasPinReady && hasPwdReady
                              : mode === 'password'
                              ? hasPwdReady
                              : hasPinReady;
                          return (
                            <span className="inline-flex items-center gap-1.5">
                              <strong className="bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded text-slate-700 dark:text-slate-200">
                                {label}
                              </strong>
                              <span
                                className={`text-[10px] font-bold ${
                                  ready ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {ready ? 'مفعّل' : 'غير مكتمل'}
                              </span>
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {!isCurrent && u.active && (
                      <button
                        onClick={() => switchUser(u.id)}
                        className="flex-1 py-1.5 px-2.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white font-semibold flex items-center justify-center gap-1 hover:bg-slate-800 transition-colors"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>دخول بهذا الحساب</span>
                      </button>
                    )}
                    {(isSuperAdmin || (canManageUsers && u.branchId === currentBranch.id && u.role !== 'super_admin' && u.role !== 'tenant_admin')) && (
                      <>
                        <button
                          onClick={() => openEditUserModal(u)}
                          className="py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </button>
                        <button
                          onClick={() => deleteUser(u.id)}
                          disabled={isCurrent}
                          className="py-1.5 px-2.5 rounded-lg border border-rose-200 text-rose-600 font-semibold flex items-center gap-1 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: ROLE TEMPLATES MANAGEMENT (Super Admin & Admins) */}
      {activeTab === 'templates' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-gradient-to-r from-teal-50 to-emerald-50 dark:from-teal-950/30 dark:to-emerald-950/20 border border-teal-200 dark:border-teal-800/60 flex items-start gap-3 text-xs text-slate-700 dark:text-slate-300">
            <Sparkles className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <strong className="block text-slate-900 dark:text-slate-100 font-bold">
                نظام قوالب الصلاحيات المرنة للسوبر أدمن
              </strong>
              <p>
                يمكنك كمسؤول عام إنشاء قوالب صلاحيات مخصصة (مثل: &quot;مشرف مبيعات مسائي&quot;، &quot;أمين مخزن وجرد&quot;، &quot;محاسب مالي&quot;)،
                وتسميتها وتعديل الصلاحيات الممنوحة لها بدقة، وتطبيق أي قالب بضغطة زر على أي مستخدم في النظام.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {roleTemplates.map((tpl) => {
              const assignedUsersCount = users.filter((u) => {
                if (tpl.roleKey && u.role === tpl.roleKey) return true;
                return false;
              }).length;

              return (
                <div
                  key={tpl.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-4 text-xs shadow-sm hover:border-teal-500 dark:hover:border-teal-500 transition-all"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">{tpl.name}</h3>
                          {tpl.isSystem ? (
                            <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              افتراضي
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-teal-100 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300">
                              مخصص
                            </span>
                          )}
                        </div>
                        <p className="text-slate-500 mt-1 text-[11px] leading-relaxed">{tpl.description}</p>
                      </div>
                      <Shield className="w-5 h-5 text-teal-700 shrink-0" />
                    </div>

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">عدد الصلاحيات الممنوحة:</span>
                        <strong className="text-teal-700 dark:text-teal-400 tabular-nums font-bold">
                          {tpl.permissions.length} / {ALL_PERMISSIONS.length}
                        </strong>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">المستخدمون المقترنون:</span>
                        <strong className="tabular-nums text-slate-700 dark:text-slate-300">
                          {assignedUsersCount} موظف
                        </strong>
                      </div>
                    </div>

                    {/* Permission Badges Preview */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="text-[11px] font-semibold text-slate-500 mb-1.5">أبرز الصلاحيات المتضمنة:</div>
                      <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                        {tpl.permissions.slice(0, 8).map((permKey) => {
                          const permObj = ALL_PERMISSIONS.find((p) => p.key === permKey);
                          return (
                            <span
                              key={permKey}
                              className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-700 dark:text-slate-300 font-medium"
                            >
                              {permObj?.label || permKey}
                            </span>
                          );
                        })}
                        {tpl.permissions.length > 8 && (
                          <span className="px-2 py-0.5 rounded bg-teal-50 dark:bg-teal-950/40 text-[11px] text-teal-700 dark:text-teal-400 font-bold">
                            +{tpl.permissions.length - 8} صلاحية أخرى
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      onClick={() => openEditTemplateModal(tpl)}
                      className="flex-1 py-1.5 px-3 rounded-lg bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 font-semibold hover:bg-teal-100 flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>تعديل القالب</span>
                    </button>
                    {!tpl.isSystem && (
                      <button
                        onClick={() => deleteRoleTemplate(tpl.id)}
                        className="py-1.5 px-3 rounded-lg border border-rose-200 text-rose-600 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-1 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TEMPLATE CREATE / EDIT MODAL */}
      {showTemplateModal && editingTemplate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/50">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-slate-100">
                <Layers className="w-4 h-4 text-teal-700" />
                <span>{editingTemplate.id ? 'تعديل قالب الصلاحيات' : 'إنشاء قالب صلاحيات جديد (سوبر أدمن)'}</span>
              </div>
              <button
                onClick={() => setShowTemplateModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                    اسم القالب <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={editingTemplate.name}
                    placeholder="مثال: مشرف مبيعات مسائي، أمين مستودع، محاسب عام..."
                    onChange={(e) => setEditingTemplate({ ...editingTemplate, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600 font-semibold"
                    required
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                    وصف القالب والمهام المسندة إليه
                  </label>
                  <input
                    type="text"
                    value={editingTemplate.description}
                    placeholder="وصف مختصر للوظيفة والصلاحيات المخولة لصاحب هذا القالب"
                    onChange={(e) => setEditingTemplate({ ...editingTemplate, description: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>

              {/* Permission Selection Strip */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                      الصلاحيات الممنوحة للقالب
                    </span>
                    <span className="bg-teal-100 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 font-bold px-2 py-0.5 rounded text-[11px] tabular-nums">
                      {editingTemplate.permissions.length} من {ALL_PERMISSIONS.length}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={selectAllTemplatePermissions}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-teal-700 dark:text-teal-400 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      تحديد كل الصلاحيات
                    </button>
                    <button
                      type="button"
                      onClick={clearAllTemplatePermissions}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-rose-600 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      إلغاء التحديد
                    </button>
                  </div>
                </div>

                {/* Grouped Permissions */}
                <div className="space-y-4 max-h-[46dvh] overflow-y-auto pr-1">
                  {permissionGroups.map((group) => {
                    const groupPerms = ALL_PERMISSIONS.filter((p) => p.group === group);
                    return (
                      <div key={group} className="space-y-2">
                        <div className="font-bold text-xs text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/60 px-3 py-1 rounded-md">
                          {group}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {groupPerms.map((perm) => {
                            const checked = editingTemplate.permissions.includes(perm.key);
                            return (
                              <label
                                key={perm.key}
                                className={`flex items-center justify-between p-2.5 rounded-lg border cursor-pointer transition-colors ${
                                  checked
                                    ? 'border-teal-600/60 bg-teal-50/50 dark:bg-teal-950/20'
                                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                }`}
                              >
                                <div>
                                  <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                                    {perm.label}
                                  </span>
                                  <span className="text-[11px] text-slate-400 font-mono-tabular">{perm.key}</span>
                                </div>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleTemplatePermission(perm.key)}
                                  className="w-4 h-4 accent-teal-700 cursor-pointer"
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 bg-slate-50/70 dark:bg-slate-950/50">
              <button
                onClick={() => setShowTemplateModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                إلغاء
              </button>
              <button
                onClick={handleSaveTemplate}
                className="px-5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 transition-colors shadow-sm"
              >
                {editingTemplate.id ? 'حفظ تعديلات القالب' : 'إنشاء وحفظ القالب'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* USER CREATE / EDIT MODAL */}
      {showModal && editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2.5 sm:p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/50">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-slate-100">
                <ShieldCheck className="w-4 h-4 text-teal-700" />
                <span>بيانات المستخدم وتحديد الفرع والصلاحيات</span>
              </div>
              <button
                onClick={() => setShowModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">الاسم الكامل</label>
                  <input
                    type="text"
                    value={editingUser.name}
                    onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-slate-100 font-semibold"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">البريد الإلكتروني</label>
                  <input
                    type="email"
                    dir="ltr"
                    value={editingUser.email}
                    onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">الدور الوظيفي الأساسي</label>
                  <select
                    value={editingUser.role}
                    onChange={(e) => handleRoleChange(e.target.value as RoleKey)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    {(Object.keys(ROLE_LABELS) as RoleKey[])
                      .filter((r) => isSuperAdmin || (r !== 'super_admin' && r !== 'tenant_admin'))
                      .map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                    الفرع المحدد للمستخدم (تقييد الدخول)
                  </label>
                  <select
                    value={editingUser.branchId}
                    disabled={!isSuperAdmin || editingUser.role === 'super_admin'}
                    onChange={(e) => setEditingUser({ ...editingUser, branchId: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-75"
                  >
                    {isSuperAdmin && editingUser.role === 'super_admin' && (
                      <option value="all">جميع الفروع (للسوبر أدمن فقط)</option>
                    )}
                    {(isSuperAdmin ? branches : branches.filter((b) => b.id === currentBranch.id)).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>
                {(editingUser.role === 'sales_rep' || editingUser.salesRepId || editingUser.customPermissions?.includes('sales_reps.view_own')) && (
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      ربط الحساب ببطاقة مندوب المبيعات والتحصيل
                    </label>
                    <select
                      value={editingUser.salesRepId || ''}
                      onChange={(e) =>
                        setEditingUser({
                          ...editingUser,
                          salesRepId: e.target.value || undefined,
                        })
                      }
                      className={`w-full rounded-lg border bg-white dark:bg-slate-950 px-3 py-2 ${
                        editingUser.role === 'sales_rep' && !editingUser.salesRepId
                          ? 'border-amber-400 dark:border-amber-600'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      <option value="">-- اختر بطاقة المندوب المرتبط بهذا المستخدم --</option>
                      {salesReps
                        .filter((r) => r.tenantId === currentTenant.id)
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} ({r.code}){r.phone ? ` — ${r.phone}` : ''}
                          </option>
                        ))}
                    </select>
                    {editingUser.role === 'sales_rep' && !editingUser.salesRepId && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1 font-semibold">
                        يجب ربط حساب المندوب ببطاقة مندوب مسجلة حتى تظهر له مبيعاته وفواتيره وعمولاته الخاصة فقط. لن يتمكن هذا الدور من تعديل أو حذف أي فاتورة سابقة.
                      </p>
                    )}
                    {editingUser.role === 'sales_rep' && editingUser.salesRepId && (
                      <p className="text-[11px] text-teal-700 dark:text-teal-400 mt-1 font-semibold">
                        هذا الحساب مقصور على عرض مبيعات وفواتير وعمولات وأقساط هذا المندوب فقط (قراءة فقط بدون تعديل الفواتير السابقة).
                      </p>
                    )}
                  </div>
                )}
                {(editingUser.role === 'driver' || selectedDriverId || editingUser.customPermissions?.includes('driver.portal')) && (
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      ربط الحساب ببطاقة السائق (لبوابة السائق المستقلة وعهد التوصيل)
                    </label>
                    <select
                      aria-label="ربط الحساب ببطاقة السائق"
                      value={selectedDriverId}
                      onChange={(e) => setSelectedDriverId(e.target.value)}
                      className={`w-full rounded-lg border bg-white dark:bg-slate-950 px-3 py-2 ${
                        editingUser.role === 'driver' && !selectedDriverId
                          ? 'border-amber-400 dark:border-amber-600'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      <option value="">-- اختر بطاقة السائق المرتبط بهذا المستخدم --</option>
                      {storeDrivers
                        .filter((d) => d.tenantId === currentTenant.id)
                        .map((d) => {
                          const br = branches.find((b) => b.id === d.branchId);
                          return (
                            <option key={d.id} value={d.id}>
                              {d.name} — {d.phone}{br ? ` (${br.name})` : ''}
                            </option>
                          );
                        })}
                    </select>
                    {editingUser.role === 'driver' && !selectedDriverId && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1 font-semibold">
                        يُنصح بربط حساب السائق ببطاقة سائق مسجلة حتى تظهر له الطلبات المسندة له فقط وتُحسب عهدته وعمولاته تلقائياً.
                      </p>
                    )}
                    {editingUser.role === 'driver' && selectedDriverId && (
                      <p className="text-[11px] text-sky-700 dark:text-sky-400 mt-1 font-semibold">
                        عند تسجيل الدخول بهذا الحساب، سيُوجّه مباشرةً إلى «بوابة السائق المستقلة» لعرض طلباته وعهدته اليومية وعمولاته فقط.
                      </p>
                    )}
                  </div>
                )}
                {/* Credential Mode Selector + Flexible PIN / Password */}
                <div className="sm:col-span-2 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                      <span>طريقة تسجيل الدخول في بطاقة المستخدم</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-800 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={editingUser.active}
                        onChange={(e) => setEditingUser({ ...editingUser, active: e.target.checked })}
                        className="w-4 h-4 accent-teal-700"
                      />
                      <span>حساب نشط ومسموح له بالدخول</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { key: 'pin' as UserAuthMode, title: 'رمز PIN فقط', desc: '4 إلى 10 أرقام سريعة' },
                        { key: 'password' as UserAuthMode, title: 'كلمة مرور فقط', desc: 'أي طول أو رموز أو لغة' },
                        { key: 'both' as UserAuthMode, title: 'الاثنين معاً', desc: 'الدخول بـ PIN أو كلمة المرور' },
                      ]
                    ).map((opt) => {
                      const activeMode = resolveEffectiveUserAuthMode(editingUser);
                      const selected = activeMode === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setEditingUser({ ...editingUser, authMode: opt.key })}
                          className={`p-2.5 rounded-lg border text-right transition-colors ${
                            selected
                              ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 shadow-sm'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-xs">{opt.title}</span>
                            {selected && <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />}
                          </div>
                          <div className="text-[11px] opacity-75 mt-0.5">{opt.desc}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(resolveEffectiveUserAuthMode(editingUser) === 'pin' ||
                      resolveEffectiveUserAuthMode(editingUser) === 'both') && (
                      <div
                        className={
                          resolveEffectiveUserAuthMode(editingUser) === 'pin' ? 'sm:col-span-2' : ''
                        }
                      >
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                          رمز الدخول السريع (PIN — 4 إلى 10 أرقام)
                        </label>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={10}
                          value={editingUser.pinCode}
                          onChange={(e) =>
                            setEditingUser({ ...editingUser, pinCode: e.target.value.replace(/\D/g, '').slice(0, 10) })
                          }
                          placeholder={editingUser.hasPin ? 'اتركه فارغاً للإبقاء على الرمز الحالي' : 'أدخل 4 إلى 10 أرقام'}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular tracking-widest"
                        />
                        {editingUser.hasPin && !editingUser.pinCode && (
                          <p className="text-[11px] text-teal-700 dark:text-teal-400 mt-1 font-semibold">
                            رمز PIN الحالي محفوظ ومشفّر على الخادم — أدخل رمزاً جديداً فقط إذا أردت تغييره.
                          </p>
                        )}
                        {editingUser.pinCode &&
                          users.some((u) => u.id !== editingUser.id && u.pinCode === editingUser.pinCode) && (
                            <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 font-semibold">
                              تنبيه: هذا الرمز مستخدم لموظف آخر؛ يُفضّل اختيار رمز فريد لكل مستخدم.
                            </p>
                          )}
                      </div>
                    )}

                    {(resolveEffectiveUserAuthMode(editingUser) === 'password' ||
                      resolveEffectiveUserAuthMode(editingUser) === 'both') && (
                      <div
                        className={
                          resolveEffectiveUserAuthMode(editingUser) === 'password' ? 'sm:col-span-2' : ''
                        }
                      >
                        <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                          كلمة المرور (حرة — أي طول وأي حروف أو رموز أو لغة)
                        </label>
                        <div className="relative">
                          <input
                            type={showEditPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            dir="auto"
                            value={editingUser.password || ''}
                            onChange={(e) => setEditingUser({ ...editingUser, password: e.target.value })}
                            placeholder={
                              editingUser.hasPassword
                                ? 'اتركها فارغة للإبقاء على كلمة المرور الحالية'
                                : 'أدخل كلمة المرور التي تريدها...'
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => setShowEditPassword((v) => !v)}
                            aria-label={showEditPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
                          >
                            {showEditPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                        {editingUser.hasPassword && !editingUser.password ? (
                          <p className="text-[11px] text-teal-700 dark:text-teal-400 mt-1 font-semibold">
                            كلمة المرور الحالية محفوظة ومشفّرة على الخادم — أدخل كلمة جديدة فقط إذا أردت تغييرها.
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                            مسموح بأي طول وبأي حروف (عربي/إنجليزي/أي لغة) وأرقام ورموز ومسافات دون قيود.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Quick Template Applicator */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Copy className="w-3.5 h-3.5 text-teal-700" />
                    <span>تطبيق حزمة صلاحيات جاهزة من قالب:</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingUser({ ...editingUser, customPermissions: [...ROLE_PERMISSIONS[editingUser.role]] })
                    }
                    className="text-teal-700 dark:text-teal-400 hover:underline font-semibold text-[11px]"
                  >
                    استعادة صلاحيات الدور الافتراضية
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {roleTemplates
                    .filter((tpl) => isSuperAdmin || (tpl.roleKey !== 'super_admin' && tpl.roleKey !== 'tenant_admin'))
                    .map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => applyTemplateToUser(tpl)}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-teal-50 dark:hover:bg-teal-950/40 hover:border-teal-600 text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1 transition-colors"
                      >
                        <Layers className="w-3 h-3 text-teal-700" />
                        <span>{tpl.name}</span>
                        <span className="text-[11px] text-slate-400 tabular-nums">({tpl.permissions.length})</span>
                      </button>
                    ))}
                </div>
              </div>

              {/* Granular Permission Checklist Grouped by Operation */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                      الصلاحيات التفصيلية للعمليات (المحاسبة، الشجرة، المخازن، كارت الصنف، العملاء)
                    </span>
                    <span className="text-teal-700 dark:text-teal-400 font-bold tabular-nums">
                      {(editingUser.customPermissions || ROLE_PERMISSIONS[editingUser.role]).length} من{' '}
                      {ALL_PERMISSIONS.length}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingUser({
                          ...editingUser,
                          customPermissions: ALL_PERMISSIONS.filter(
                            (p) => isSuperAdmin || p.key !== 'tenant.super_admin'
                          ).map((p) => p.key),
                        })
                      }
                      className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                    >
                      منح الكل
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingUser({ ...editingUser, customPermissions: [] })}
                      className="text-[11px] font-semibold text-rose-600 hover:underline"
                    >
                      سحب الكل
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPermGroupFilter('all')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                      permGroupFilter === 'all'
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    الكل ({ALL_PERMISSIONS.filter((p) => isSuperAdmin || p.key !== 'tenant.super_admin').length})
                  </button>
                  {permissionGroups.map((group) => {
                    const currentPerms = editingUser.customPermissions || ROLE_PERMISSIONS[editingUser.role];
                    const totalInGroup = ALL_PERMISSIONS.filter(
                      (p) => p.group === group && (isSuperAdmin || p.key !== 'tenant.super_admin')
                    );
                    if (totalInGroup.length === 0) return null;
                    const enabledInGroup = totalInGroup.filter((p) => currentPerms.includes(p.key)).length;
                    const activeChip = permGroupFilter === group;
                    return (
                      <button
                        key={group}
                        type="button"
                        onClick={() => setPermGroupFilter(activeChip ? 'all' : group)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                          activeChip
                            ? 'bg-teal-700 text-white border-teal-700'
                            : enabledInGroup > 0
                            ? 'bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 border-teal-200 dark:border-teal-800'
                            : 'bg-white dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {group} <span className="tabular-nums opacity-80">({enabledInGroup}/{totalInGroup.length})</span>
                      </button>
                    );
                  })}
                </div>

                <input
                  type="search"
                  value={permSearch}
                  onChange={(e) => setPermSearch(e.target.value)}
                  placeholder="ابحث داخل الصلاحيات (مثال: سائق، عهدة، حذف، تقارير، ثيم، استضافة، مناديب)..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />

                <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                  {permissionGroups
                    .filter((g) => permGroupFilter === 'all' || g === permGroupFilter)
                    .map((group) => {
                    const q = permSearch.trim().toLowerCase();
                    const groupPerms = ALL_PERMISSIONS.filter(
                      (p) =>
                        p.group === group &&
                        (isSuperAdmin || p.key !== 'tenant.super_admin') &&
                        (!q || p.label.toLowerCase().includes(q) || p.group.toLowerCase().includes(q) || p.key.toLowerCase().includes(q))
                    );
                    if (groupPerms.length === 0) return null;
                    const currentPerms = editingUser.customPermissions || ROLE_PERMISSIONS[editingUser.role];
                    const allGroupChecked = groupPerms.every((p) => currentPerms.includes(p.key));
                    const enabledCount = groupPerms.filter((p) => currentPerms.includes(p.key)).length;

                    return (
                      <div key={group} className="space-y-1.5">
                        <div className="flex items-center justify-between bg-slate-100 dark:bg-slate-800/60 px-3 py-1 rounded-md">
                          <span className="font-bold text-[11px] text-slate-700 dark:text-slate-300">
                            {group} <span className="tabular-nums text-slate-500">({enabledCount}/{groupPerms.length})</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const groupKeys = groupPerms.map((p) => p.key);
                              const next = allGroupChecked
                                ? currentPerms.filter((k) => !groupKeys.includes(k))
                                : Array.from(new Set([...currentPerms, ...groupKeys]));
                              setEditingUser({ ...editingUser, customPermissions: next });
                            }}
                            className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline"
                          >
                            {allGroupChecked ? 'إلغاء المجموعة' : 'تحديد المجموعة'}
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {groupPerms.map((perm) => {
                            const checked = currentPerms.includes(perm.key);
                            return (
                              <label
                                key={perm.key}
                                className={`flex items-center justify-between p-2 rounded-lg border cursor-pointer transition-colors ${
                                  checked
                                    ? 'border-teal-600/50 bg-teal-50/40 dark:bg-teal-950/20'
                                    : 'border-slate-200 dark:border-slate-800'
                                }`}
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold block text-slate-900 dark:text-slate-100 truncate">
                                    {perm.label}
                                  </span>
                                  <span className="block text-[11px] text-slate-400 font-mono-tabular">
                                    {perm.key}
                                  </span>
                                </div>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => togglePermission(perm.key)}
                                  className="w-4 h-4 accent-teal-700 shrink-0"
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 bg-slate-50/70 dark:bg-slate-950/50">
              <button
                onClick={() => setShowModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إلغاء
              </button>
              <button
                onClick={() => {
                  if (!editingUser.name.trim() || !editingUser.email.trim()) {
                    notifyToast('error', 'الاسم والبريد الإلكتروني مطلوبان.');
                    return;
                  }
                  const mode = resolveEffectiveUserAuthMode(editingUser);
                  const cleanPin = String(editingUser.pinCode || '').trim();
                  const rawPwd = typeof editingUser.password === 'string' ? editingUser.password : '';
                  if (mode === 'pin' || mode === 'both') {
                    if (cleanPin && !/^\d{4,10}$/.test(cleanPin)) {
                      notifyToast('error', 'رمز PIN يجب أن يتكون من 4 إلى 10 أرقام فقط.');
                      return;
                    }
                    if (!cleanPin && !editingUser.hasPin) {
                      notifyToast('error', 'يرجى إدخال رمز PIN (من 4 إلى 10 أرقام).');
                      return;
                    }
                  }
                  if (mode === 'password' || mode === 'both') {
                    if (rawPwd.length === 0 && !editingUser.hasPassword) {
                      notifyToast('error', 'يرجى إدخال كلمة المرور المختارة.');
                      return;
                    }
                  }
                  upsertUser({ ...editingUser, authMode: mode });
                  // Keep driver card linkage synchronized with user account
                  storeDrivers
                    .filter((d) => d.tenantId === currentTenant.id)
                    .forEach((d) => {
                      if (d.id === selectedDriverId && d.userId !== editingUser.id) {
                        upsertStoreDriver({ ...d, userId: editingUser.id });
                      } else if (d.id !== selectedDriverId && d.userId === editingUser.id) {
                        upsertStoreDriver({ ...d, userId: undefined });
                      }
                    });
                  setShowModal(false);
                }}
                className="px-5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 shadow-sm"
              >
                حفظ المستخدم والصلاحيات
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
