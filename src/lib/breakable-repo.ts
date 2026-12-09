const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[char]!));

// Break repository labels at path and name boundaries, never in the middle of a word.
export const breakableRepo = (repo: string) => repo
  .split(/(?<=[/.-])/)
  .map(escapeHtml)
  .join('<wbr>');
