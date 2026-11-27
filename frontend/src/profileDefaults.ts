export type AccountDefaults = {
  read_only: boolean;
  is_technician: boolean;
  is_extra_technician: boolean;
  is_active: boolean;
  mobile_available: boolean;
};
export type PermissionProfile = {
  id: number;
  name: string;
  // Compatibility value for existing accounts; not an additional visible profile.
  role: string;
  permissions: Record<string, boolean>;
  account_defaults?: Partial<AccountDefaults>;
  organizational_groups?: number[];
  active: boolean;
  version: number;
};
export function accountDefaults(
  profile: Pick<PermissionProfile, "role" | "account_defaults">,
): AccountDefaults {
  return {
    read_only: false,
    is_technician: profile.role === "technician",
    is_extra_technician: false,
    is_active: true,
    mobile_available: true,
    ...profile.account_defaults,
  };
}
export function profileAssignment(
  profile: PermissionProfile,
  groups: { id: number; active: boolean }[],
) {
  const active = new Set(
    groups.filter((group) => group.active).map((group) => group.id),
  );
  return {
    ...accountDefaults(profile),
    organizational_groups: (profile.organizational_groups || []).filter((id) =>
      active.has(id),
    ),
    role: profile.role,
    permission_profile: profile.id,
    profile_version: profile.version,
    permission_overrides: { ...profile.permissions },
  };
}
