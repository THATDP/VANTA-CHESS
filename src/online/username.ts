export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

/** Internal address required by Supabase Auth; never shown as a login field. */
export function usernameAuthAddress(value: string): string {
  return `${normalizeUsername(value)}@players.vantachess.invalid`;
}

export function usernameError(value: string): string | null {
  const username = value.trim();
  if (!username) return "Informe um nome de usuário.";
  if (!USERNAME_PATTERN.test(username)) return "Use de 3 a 20 letras, números ou _ (sem espaços).";
  return null;
}

export function displayNameError(value: string): string | null {
  if (/[\u0000-\u001f\u007f]/.test(value)) return "O nome contém caracteres inválidos.";
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 24) return "Use de 2 a 24 caracteres para o nome de exibição.";
  return null;
}

export function passwordError(value: string): string | null {
  if (value.length < 8) return "A senha deve ter pelo menos 8 caracteres.";
  if (value.length > 72) return "A senha deve ter no máximo 72 caracteres.";
  return null;
}
