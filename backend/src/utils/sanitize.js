const SECRET_PATTERNS = [
  // Key-value style secrets
  /(\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*)(["']?)[^\s"'`&;,]+(\2)/gi,
  // Bearer tokens
  /(\bBearer\s+)[A-Za-z0-9._\-+/=]{8,}/gi,
  // Common provider tokens (GitHub, GitLab, Google/Gemini, OpenAI, Slack, AWS)
  /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_\-]{16,}|AIza[0-9A-Za-z\-_]{25,}|sk-[A-Za-z0-9\-_]{20,}|xox[baprs]-[A-Za-z0-9\-]{10,}|AKIA[0-9A-Z]{16})\b/g,
  // URLs with embedded credentials https://user:pass@host
  /(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi,
];

export function sanitizeText(input) {
  if (input === null || input === undefined) return input;
  let text = String(input);

  text = text.replace(SECRET_PATTERNS[0], '$1$2[REDACTED]$3');
  text = text.replace(SECRET_PATTERNS[1], '$1[REDACTED]');
  text = text.replace(SECRET_PATTERNS[2], '[REDACTED_TOKEN]');
  text = text.replace(SECRET_PATTERNS[3], '$1$2:[REDACTED]@');

  return text;
}

export function sanitizeErrorMessage(err, extraSecrets = []) {
  let msg = err instanceof Error ? err.message : String(err || 'Unknown error');
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 4) {
      msg = msg.split(secret).join('[REDACTED]');
    }
  }
  return sanitizeText(msg);
}
