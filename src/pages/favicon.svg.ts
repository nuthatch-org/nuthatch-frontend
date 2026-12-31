import { darkColors } from '../lib/brick';

export function GET() {
  return new Response(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Nuthatch"><rect width="512" height="512" rx="96" fill="${darkColors.bg}"/><path d="M104,112 H180 V400 H104 Z" fill="${darkColors.text}"/><path d="M332,112 H408 V400 H332 Z" fill="${darkColors.text}"/><path d="M104,86 L180,124 L318,318 L318,404 L312,452 L286,408 L104,204 Z" fill="${darkColors.text}"/><circle cx="296" cy="374" r="14" fill="${darkColors.brick}"/></svg>`, {
    headers: { 'Content-Type': 'image/svg+xml' },
  });
}
