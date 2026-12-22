import type { Member } from './types';

// A staff title in the register never confers sign-in access. Historical
// supervisor and combined-role rows remain available to the owner for review.
export function estateRole(member: Member) {
  const role = member.roles[0];
  return member.roles.length === 1 && (role === 'manager' || role === 'clerk') ? role : null;
}

export function hasSeat(members: Member[], email: string) {
  const member = members.find(m => m.email.toLowerCase() === email.toLowerCase());
  if (!member?.active) return false;
  const role = estateRole(member);
  return !!role && !members.some(m => m !== member && m.active && estateRole(m) === role);
}

export type AccountHistory = { email: string; invitedAt?: string; logins: string[] };
