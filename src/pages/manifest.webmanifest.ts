import { darkColors } from '../lib/brick';

export function GET() {
  return Response.json({
    name: 'Nuthatch',
    start_url: '/',
    theme_color: darkColors.bg,
    background_color: darkColors.bg,
  });
}
