// Web institucional EMICOH S.A.
if (window.top !== window.self) { try { window.top.location = window.self.location.href; } catch (e) { document.body.innerHTML = ''; } }

const $ = s => document.querySelector(s);
const cab = $('#cabecera'), nav = $('#nav'), menu = $('#menu');

// Cabecera transparente sobre la foto y sólida al bajar
const pintarCabecera = () => cab.classList.toggle('solido', window.scrollY > 40 || nav.classList.contains('open'));
addEventListener('scroll', pintarCabecera, { passive: true });
pintarCabecera();

// Menú en celulares
menu.onclick = () => {
  const abierto = nav.classList.toggle('open');
  menu.setAttribute('aria-expanded', abierto);
  pintarCabecera();
};
nav.querySelectorAll('a').forEach(a => a.addEventListener('click', () => { nav.classList.remove('open'); menu.setAttribute('aria-expanded', false); pintarCabecera(); }));

// Aparición suave al hacer scroll
const rev = document.querySelectorAll('.rev');
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('ver'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
  rev.forEach(el => io.observe(el));
} else rev.forEach(el => el.classList.add('ver'));

// Galería con visor
const fotos = [...document.querySelectorAll('#galeria button')];
const visor = $('#visor'), vImg = visor.querySelector('img'), vTxt = visor.querySelector('p');
let actual = 0;
function mostrar(i) {
  actual = (i + fotos.length) % fotos.length;
  const b = fotos[actual];
  vImg.src = b.dataset.grande; vImg.alt = b.querySelector('img').alt; vTxt.textContent = b.dataset.texto;
}
fotos.forEach((b, i) => b.onclick = () => { mostrar(i); visor.classList.add('abierto'); document.body.style.overflow = 'hidden'; visor.querySelector('.x').focus(); });
const cerrarVisor = () => { visor.classList.remove('abierto'); document.body.style.overflow = ''; fotos[actual].focus(); };
visor.querySelector('.x').onclick = cerrarVisor;
visor.querySelector('.ant').onclick = () => mostrar(actual - 1);
visor.querySelector('.sig').onclick = () => mostrar(actual + 1);
visor.onclick = e => { if (e.target === visor) cerrarVisor(); };
addEventListener('keydown', e => {
  if (!visor.classList.contains('abierto')) return;
  if (e.key === 'Escape') cerrarVisor();
  if (e.key === 'ArrowLeft') mostrar(actual - 1);
  if (e.key === 'ArrowRight') mostrar(actual + 1);
});
let x0 = null;
visor.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
visor.addEventListener('touchend', e => { if (x0 === null) return; const d = e.changedTouches[0].clientX - x0; if (Math.abs(d) > 50) mostrar(actual + (d < 0 ? 1 : -1)); x0 = null; });

// Formulario de contacto (aún sin envío)
$('#fContacto').onsubmit = e => {
  e.preventDefault();
  alert('Gracias por escribirnos. Este formulario estará activo pronto.');
};
