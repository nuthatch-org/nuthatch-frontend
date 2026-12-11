import { z } from 'zod';

function isGitHubRepositoryUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const segments = url.pathname.split('/');
    return (
      url.protocol === 'https:' &&
      url.hostname === 'github.com' &&
      url.port === '' &&
      url.username === '' &&
      url.password === '' &&
      url.search === '' &&
      url.hash === '' &&
      url.href === value &&
      segments.length === (value.endsWith('/') ? 4 : 3) &&
      /^[A-Za-z0-9_.-]+$/.test(segments[1]) &&
      /^[A-Za-z0-9_.-]+$/.test(segments[2])
    );
  } catch {
    return false;
  }
}

export const repoSchema = z
  .string()
  .url()
  .refine(isGitHubRepositoryUrl, {
    message: 'repo must be an https://github.com/<owner>/<name> URL',
  })
  .optional();
