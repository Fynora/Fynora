import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, UserX } from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { RequirePermission } from '../components/ProtectedRoute';
import { FormPanel } from '../components/FormPanel';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PasswordInput } from '../components/PasswordInput';
import { useAdminAuth } from '../context/AdminAuthContext';
import { useNotify } from '../context/NotificationContext';
import { adminRolesApi, adminTeamApi } from '../api/endpoints';
import { withSep } from '../lib/withSep';
import type { AddAdminRequest, AdminMemberDto } from '../types';

const SUPER_ADMIN = 'SUPER_ADMIN';

const BLANK: AddAdminRequest = { fullName: '', email: '', roleName: SUPER_ADMIN, password: '' };

const STATUS: Record<string, { label: string; className: string }> = {
  ACTIVE: { label: 'Active', className: 'bg-success-bg text-success' },
  SUSPENDED: { label: 'Suspended', className: 'bg-danger-bg text-danger' },
  RETIRED: { label: 'Retired', className: 'bg-bg text-muted border border-border' },
};

function errorMessage(err: unknown, fallback: string): string {
  return (err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;
}

function AddAdminForm({ onCancel, onSubmit, submitting, error }: {
  onCancel: () => void;
  onSubmit: (values: AddAdminRequest) => void;
  submitting: boolean;
  error: string | null;
}) {
  const [form, setForm] = useState<AddAdminRequest>(BLANK);
  const id = useId();
  const { data: roles } = useQuery({ queryKey: ['admin-roles-for-add-admin'], queryFn: () => adminRolesApi.listRoles() });
  // Only roles that open something in this portal. A role with no permissions (USER) gives an
  // admin account nothing to do here.
  // BOOTSTRAP_ADMIN is first-run setup's own role, never one to hand out (the server refuses it).
  const roleOptions = (roles ?? [])
    .filter((r) => r.permissions.length > 0 && r.name !== 'BOOTSTRAP_ADMIN')
    .map((r) => r.name);
  if (!roleOptions.includes(form.roleName)) roleOptions.unshift(form.roleName);

  return (
    <FormPanel
      title="Add an admin"
      onCancel={onCancel}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(form);
      }}
      error={error}
      submitting={submitting}
      submitLabel="Add admin"
    >
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label htmlFor={`${id}-fullName`} className="text-xs font-medium text-muted mb-1 block">Full name</label>
          <input
            id={`${id}-fullName`}
            required
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label htmlFor={`${id}-email`} className="text-xs font-medium text-muted mb-1 block">Email</label>
          <input
            id={`${id}-email`}
            required
            type="email"
            autoComplete="off"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label htmlFor={`${id}-role`} className="text-xs font-medium text-muted mb-1 block">Role</label>
          <select
            id={`${id}-role`}
            value={form.roleName}
            onChange={(e) => setForm({ ...form, roleName: e.target.value })}
            className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm"
          >
            {roleOptions.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-password`} className="text-xs font-medium text-muted mb-1 block">Starting password</label>
          <PasswordInput
            id={`${id}-password`}
            required
            minLength={8}
            maxLength={72}
            autoComplete="new-password"
            value={form.password}
            onChange={(password) => setForm({ ...form, password })}
          />
        </div>
      </div>
      <p className="text-xs text-muted mt-3">
        Give them this password yourself. At their first sign-in they add their own mobile number and
        set up two-step sign-in. Common passwords, and their own name or email, are not accepted.
      </p>
    </FormPanel>
  );
}

function SetupState({ member }: { member: AdminMemberDto }) {
  if (member.status === 'RETIRED') return <span className="text-muted">—</span>;
  const steps = [
    { done: member.hasSignedIn, label: 'Signed in' },
    { done: member.emailVerified, label: member.emailVerified ? 'Email verified' : 'Email not verified' },
    { done: member.phoneVerified, label: member.hasPhone ? 'Phone verified' : 'No phone yet' },
    { done: member.twoStepEnabled, label: 'Two-step on' },
  ];
  return (
    <ul className="space-y-0.5">
      {steps.map((s) => (
        <li key={s.label} className={`text-xs ${s.done ? 'text-success' : 'text-muted'}`}>
          {s.done ? '✓' : '·'} {s.label}
        </li>
      ))}
    </ul>
  );
}

function AdminsTable() {
  const { roles, logout } = useAdminAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const isSuperAdmin = roles.includes(SUPER_ADMIN);
  const [showAdd, setShowAdd] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [confirmRetire, setConfirmRetire] = useState<AdminMemberDto | null>(null);

  const { data, isLoading, error } = useQuery({ queryKey: ['admin-team'], queryFn: () => adminTeamApi.list() });

  const addMutation = useMutation({
    mutationFn: (values: AddAdminRequest) => adminTeamApi.add(values),
    onSuccess: (added) => {
      setShowAdd(false);
      setAddError(null);
      notify.success(`${added.fullName} added. Tell them their starting password.`);
      void queryClient.invalidateQueries({ queryKey: ['admin-team'] });
    },
    onError: (err) => setAddError(errorMessage(err, 'Could not add this admin.')),
  });

  const retireMutation = useMutation({
    mutationFn: (member: AdminMemberDto) => adminTeamApi.retire(member.id),
    onSuccess: (retired, member) => {
      setConfirmRetire(null);
      if (member.you) {
        // This account can no longer do anything: its sessions ended on the server already.
        logout();
        return;
      }
      notify.success(`${retired.fullName} retired.`);
      void queryClient.invalidateQueries({ queryKey: ['admin-team'] });
    },
    onError: (err) => {
      setConfirmRetire(null);
      notify.error(errorMessage(err, 'Could not retire this admin.'));
    },
  });

  const columns: DataTableColumn<AdminMemberDto>[] = [
    {
      header: 'Name',
      render: (m) => (
        <span className="font-medium text-ink">
          {/* The account's own page holds its roles, suspension and profile: the same page a
              customer's row opens. A retired account has nothing left to change there. */}
          {m.status === 'RETIRED'
            ? m.fullName
            : <Link to={`/users/${m.id}`} className="hover:text-primary">{m.fullName}</Link>}
          {m.you && <span className="ml-2 text-[11px] font-semibold rounded-full px-2 py-0.5 bg-primary/10 text-primary">You</span>}
        </span>
      ),
    },
    { header: 'Email', render: (m) => (m.status === 'RETIRED' ? <span className="text-muted">Released</span> : m.email), cellClassName: 'text-muted' },
    { header: 'Roles', render: (m) => m.roleNames.join(', ') || '—', cellClassName: 'text-muted' },
    {
      header: 'Status',
      render: (m) => {
        const s = STATUS[m.status] ?? { label: m.status, className: 'bg-danger-bg text-danger' };
        return <span className={`text-xs font-semibold rounded-full px-2.5 py-1 ${s.className}`}>{s.label}</span>;
      },
    },
    { header: 'Set up', render: (m) => <SetupState member={m} /> },
    {
      header: 'Added',
      render: (m) => withSep(new Date(m.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })),
      cellClassName: 'text-muted whitespace-nowrap',
    },
    {
      header: '',
      headerClassName: 'text-right',
      cellClassName: 'text-right',
      render: (m) => (isSuperAdmin && m.status !== 'RETIRED' ? (
        <button
          type="button"
          onClick={() => setConfirmRetire(m)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-danger hover:underline"
        >
          <UserX size={14} /> {m.you ? 'Retire my account' : 'Retire'}
        </button>
      ) : null),
    },
  ];

  return (
    <div className="space-y-4">
      {isSuperAdmin && !showAdd && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 bg-primary hover:bg-primary-dark text-on-primary text-sm font-semibold rounded-lg px-3.5 py-2"
          >
            <Plus size={16} /> Add admin
          </button>
        </div>
      )}

      {showAdd && (
        <AddAdminForm
          submitting={addMutation.isPending}
          error={addError}
          onCancel={() => {
            setShowAdd(false);
            setAddError(null);
          }}
          onSubmit={(values) => addMutation.mutate(values)}
        />
      )}

      <DataTable
        columns={columns}
        rows={data}
        keyFor={(m) => m.id}
        loading={isLoading}
        error={error}
        emptyMessage="No admin accounts."
      />

      {confirmRetire && (
        <ConfirmDialog
          title={confirmRetire.you ? 'Retire your own admin account?' : `Retire ${confirmRetire.fullName}?`}
          message={
            (confirmRetire.you ? 'You will be signed out at once and cannot sign in to this account again. ' : 'They are signed out everywhere at once. ')
            + 'Every role is removed, and the email address and phone number are released so another admin account can use them. '
            + 'Their name stays in the history. This cannot be undone.'
          }
          confirmLabel={confirmRetire.you ? 'Retire my account' : 'Retire'}
          danger
          busy={retireMutation.isPending}
          onConfirm={() => retireMutation.mutate(confirmRetire)}
          onCancel={() => setConfirmRetire(null)}
        />
      )}
    </div>
  );
}

export default function Admins() {
  return (
    <AdminLayout title="Admins" subtitle="Everyone who can sign in to this admin portal. Customers are on the Users page.">
      <RequirePermission permission="USER_VIEW">
        <AdminsTable />
      </RequirePermission>
    </AdminLayout>
  );
}
