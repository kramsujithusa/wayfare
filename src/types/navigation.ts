export type PageRoute =
  | 'home'
  | 'assistant'
  | 'contact'
  | 'auth'
  | 'dashboard'
  | 'admin';

export const ADMIN_EMAIL = 'ramsujithkandula8177@gmail.com';

export interface AuthUser {
  name: string;
  email: string;
  homeAirport?: string;
}

export function isAdminUser(user: AuthUser | null): boolean {
  return Boolean(
    user && user.email.trim().toLowerCase() === ADMIN_EMAIL
  );
}
