import type { Person } from './types';

// Job titles belong to the staff register. Sign-in permissions are assigned separately.
export const staffRoles = {
  manager: 'Manager',
  clerk: 'Clerk',
  director: 'Director',
  supervisor: 'Team supervisor',
  dairy: 'Cattle attendant',
  poultry: 'Poultry attendant',
};

export function staffRoleValue(title = '') {
  const value = title.trim().toLowerCase();
  if (value === 'overall manager') return 'manager';
  if (value === 'team supervisor') return 'supervisor';
  return Object.hasOwn(staffRoles, value) ? value : title.trim();
}

export function staffRoleLabel(title?: string) {
  const role = staffRoleValue(title);
  return Object.hasOwn(staffRoles, role) ? staffRoles[role as keyof typeof staffRoles] : role || 'Staff';
}

export function isActiveManager(person: Person) {
  return person.kind === 'staff' && person.active && staffRoleValue(person.staffRole) === 'manager';
}
