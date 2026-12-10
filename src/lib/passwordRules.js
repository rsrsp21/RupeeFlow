// Checked on the device only: with end-to-end encryption the password never
// reaches the server, so there is nothing for the server to check. Used by
// the sign-up and password-reset checklists. Pure regex.
export const PASSWORD_RULES = [
  { label: 'At least 8 characters', test: (pw) => pw.length >= 8 },
  { label: 'One uppercase letter', test: (pw) => /[A-Z]/.test(pw) },
  { label: 'One lowercase letter', test: (pw) => /[a-z]/.test(pw) },
  { label: 'One number', test: (pw) => /[0-9]/.test(pw) },
];

export function passwordIssues(password) {
  const pw = password || '';
  return PASSWORD_RULES.filter((r) => !r.test(pw)).map((r) => r.label);
}
