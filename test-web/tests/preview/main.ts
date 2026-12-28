// Editor-only preview. No live Work bridge, network runner or fabricated history.
const params = new URLSearchParams(location.search);
const scheme = matchMedia('(prefers-color-scheme: dark)');
function theme() {
  const dark = params.has('dark') ? params.get('dark') !== '0' : scheme.matches;
  document.documentElement.classList.toggle('dark', dark);
}
scheme.addEventListener('change', theme);
theme();
if (params.has('panel')) void import('../../ui/panel.tsx');
else void import('../../ui/page.tsx');
