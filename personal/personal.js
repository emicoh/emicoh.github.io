// Sistema del personal - EMICOH S.A.
// Toda la seguridad real está en la base de datos (reglas y funciones del servidor).
// Esta página solo muestra lo que el servidor permite a cada cuenta.
import {
  sb, $, $$, esc, msgError, toast, abrirModal, cerrarModal, claveValida, mejorarClaves, ocultarClaves,
  fijarMantener, mantenerSesion, correoRecordado, recordarCorreo, esperaIngreso, ingresoFallido, ingresoCorrecto,
  vigilarInactividad,
} from '../cancha/comun.js?v=3';

const VERSION_CONSENTIMIENTO = 'v2-2026-12';
const TEXTO_CONSENTIMIENTO = `EMICOH S.A. usará tus datos personales, de salud, de pagos y tus documentos solo para fines laborales: contratación, planillas y pagos, seguridad y salud en el trabajo (SSOMA), seguros como el SCTR, y atención de emergencias.

Quién los ve: tú y gerencia. RRHH ve tus datos, pagos y DNI, sin datos de salud. SSOMA ve tu salud, tu contacto de emergencia y tu DNI, sin pagos. El socio de tu bocamina ve tus datos básicos, vencimientos, salud y contacto de emergencia, sin pagos ni documentos. Tus compañeros de bocamina solo ven tu nombre y cargo. No los vendemos ni los compartimos con terceros, salvo cuando una ley o una autoridad lo exija.

Cada vez que alguien de la empresa abre tu ficha o un documento queda registrado.

Puedes pedir a RRHH ver, corregir o eliminar tus datos, de acuerdo con la Ley N.° 29733 de Protección de Datos Personales.`;

const DOCS = {
  foto: { t: 'Foto tipo carnet', img: true },
  dni_frente: { t: 'DNI (frente)', img: true },
  dni_reverso: { t: 'DNI (reverso)', img: true },
  examen_medico: { t: 'Examen médico ocupacional' },
  sctr: { t: 'SCTR (seguro)' },
  certificado: { t: 'Certificados de capacitación', varios: true },
};
const ROLES = { gerente: 'Gerencia', rrhh: 'RRHH', ssoma: 'SSOMA' };
const ESTADOS = {
  preinscrito: ['Registrado, sin activar', 'amarillo'],
  pendiente: ['Solicitud por aprobar', 'azul'],
  activo: ['Activo', 'verde'],
  baja: ['De baja', 'gris'],
};
const chip = e => { const [t, c] = ESTADOS[e] || [e, 'gris']; return `<span class="chip ${c}">${esc(t)}</span>`; };

const ETIQUETAS = {
  dni: 'DNI', nombres: 'Nombres', apellidos: 'Apellidos', fecha_nacimiento: 'Fecha de nacimiento', direccion: 'Dirección',
  celular: 'Celular', estado_civil: 'Estado civil', cargo: 'Cargo', area: 'Área', fecha_ingreso: 'Fecha de ingreso',
  grupo_sanguineo: 'Grupo sanguíneo', alergias: 'Alergias o condiciones', emergencia_nombre: 'Contacto de emergencia',
  emergencia_parentesco: 'Parentesco', emergencia_celular: 'Celular de emergencia', examen_medico_vence: 'Examen médico vence',
  sctr_vence: 'SCTR vence', banco: 'Banco', cuenta: 'Número de cuenta', cci: 'CCI', sistema_pension: 'Sistema de pensión',
  cuspp: 'CUSPP', procedencia: 'Procedencia', bocamina: 'Bocamina', consentimiento_en: 'Aceptó el uso de datos', motivo_baja: 'Motivo de baja',
};
const GRUPOS = [
  ['Datos personales', ['dni', 'nombres', 'apellidos', 'fecha_nacimiento', 'estado_civil', 'celular', 'direccion']],
  ['Trabajo', ['bocamina', 'cargo', 'area', 'procedencia', 'fecha_ingreso', 'motivo_baja']],
  ['Salud y emergencia', ['grupo_sanguineo', 'alergias', 'emergencia_nombre', 'emergencia_parentesco', 'emergencia_celular', 'examen_medico_vence', 'sctr_vence']],
  ['Pagos y pensión', ['banco', 'cuenta', 'cci', 'sistema_pension', 'cuspp']],
  ['Registro', ['consentimiento_en']],
];

let usuario = null, estado = null, rol = null, esSocio = false, miFicha = null, fichaAbierta = null;

// ---------- utilidades ----------
const fecha = d => d ? new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: 'short', year: 'numeric' }) : '';
const fechaHora = d => new Date(d).toLocaleString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function vencimiento(etq, d) {
  if (!d) return '';
  const dias = Math.round((Date.parse(d + 'T12:00:00') - Date.now()) / 86400000);
  const cls = dias < 0 ? 'mal' : dias <= 30 ? 'pronto' : '';
  return `<span class="venc ${cls}">${etq}: ${fecha(d)}${dias < 0 ? ' (vencido)' : dias <= 30 ? ' (pronto)' : ''}</span>`;
}
function datosForm(f) { return Object.fromEntries(new FormData(f).entries()); }
async function ocupado(el, fn) {
  el.classList.add('cargando');
  try { return await fn(); } catch (e) { toast(msgError(e), 'error'); } finally { el.classList.remove('cargando'); }
}
async function rpc(nombre, args) {
  const { data, error } = await sb.rpc(nombre, args);
  if (error) throw error;
  return data;
}
function mostrar(id) {
  ['#vLogin', '#vSinFicha', '#vBaja', '#vFicha', '#vPanel', '#vSelector'].forEach(v => $(v).classList.add('oculto'));
  (Array.isArray(id) ? id : [id]).forEach(v => $(v).classList.remove('oculto'));
}
function verCodigo(titulo, codigo, nota) {
  $('#mcTitulo').textContent = titulo; $('#mcCodigo').textContent = codigo; $('#mcNota').textContent = nota;
  abrirModal('#mCodigo');
}

// Reduce y vuelve a dibujar la foto: así se quitan los datos ocultos (ubicación GPS, modelo del celular)
async function prepararArchivo(file) {
  if (!file || !file.size) throw new Error('Elige un archivo');
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > 8 * 1024 * 1024) throw new Error('El PDF supera 8 MB');
    return { blob: file, ext: 'pdf', type: 'application/pdf' };
  }
  if (!/^image\//.test(file.type || '')) throw new Error('Solo fotos (JPG, PNG) o PDF');
  if (file.size > 20 * 1024 * 1024) throw new Error('La foto es demasiado grande');
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('No se pudo leer la foto. Prueba con otra en formato JPG.'); }
  const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
  return { blob, ext: 'jpg', type: 'image/jpeg' };
}
async function subirDocumento(personalId, tipo, file) {
  const p = await prepararArchivo(file);
  const ruta = `${personalId}/${tipo}/${crypto.randomUUID()}.${p.ext}`;
  const { error } = await sb.storage.from('personal').upload(ruta, p.blob, { contentType: p.type, upsert: false });
  if (error) throw error;
  await rpc('per_anotar_archivo', { p_ruta: ruta });
}
async function enlaceFirmado(ruta) {
  const { data, error } = await sb.storage.from('personal').createSignedUrl(ruta, 120);
  if (error) throw error;
  return data.signedUrl;
}
async function abrirDocumento(archivoId) {
  const ventana = window.open('', '_blank');
  if (ventana) ventana.opener = null;
  try {
    const ruta = await rpc('per_abrir_archivo', { p_archivo: archivoId });
    const url = await enlaceFirmado(ruta);
    if (ventana) ventana.location = url; else location.assign(url);
  } catch (e) { if (ventana) ventana.close(); toast(msgError(e), 'error'); }
}

// ---------- sesión ----------
async function cargar() {
  const { data: { session } } = await sb.auth.getSession();
  usuario = session?.user || null;
  pintarCabecera();
  if (!usuario) { mostrar('#vLogin'); return; }
  try {
    const st = await rpc('per_estado');
    estado = st.estado; rol = st.rol || null; esSocio = !!st.es_socio;
  } catch (e) { toast(msgError(e), 'error'); return; }
  const tieneFicha = estado === 'pendiente' || estado === 'activo';
  if (rol && tieneFicha) { mostrar(['#vSelector', '#vPanel']); iniciarPanel(); return; }
  if (rol) { mostrar('#vPanel'); iniciarPanel(); return; }
  if (tieneFicha) { mostrar('#vFicha'); await cargarFicha(); return; }
  if (estado === 'baja') { mostrar('#vBaja'); return; }
  mostrar('#vSinFicha');
}
function pintarCabecera() {
  const z = $('#zonaUsuario');
  if (!usuario) { z.innerHTML = ''; return; }
  z.innerHTML = `<span class="nota">${esc(usuario.email)}</span><button class="btn chico sec" id="btnSalir">Salir</button>`;
  $('#btnSalir').onclick = salir;
}
async function salir() {
  await sb.auth.signOut({ scope: 'local' });
  usuario = null; estado = rol = miFicha = null;
  location.reload();
}

// Pestañas del ingreso
$$('#vLogin .tabs button').forEach(b => b.onclick = () => {
  $$('#vLogin .tabs button').forEach(x => x.classList.toggle('act', x === b));
  ['login', 'registro', 'recuperar'].forEach(t => $('#f' + t[0].toUpperCase() + t.slice(1)).classList.toggle('oculto', t !== b.dataset.tab));
  ocultarClaves($('#vLogin'));
});

$('#fLogin').onsubmit = e => {
  e.preventDefault();
  const f = e.target, d = datosForm(f);
  const espera = esperaIngreso();
  if (espera) { $('#lgEspera').textContent = `Demasiados intentos. Espera ${espera} segundos.`; $('#lgEspera').classList.remove('oculto'); return; }
  ocupado(f, async () => {
    fijarMantener(!!d.mantener);
    const { error } = await sb.auth.signInWithPassword({ email: d.email.trim(), password: d.password });
    if (error) { ingresoFallido(); throw error; }
    ingresoCorrecto(); recordarCorreo(d.email.trim());
    f.reset(); await cargar();
  });
};

$('#fRegistro').onsubmit = e => {
  e.preventDefault();
  const f = e.target, d = datosForm(f);
  if (!/^\d{8}$/.test(d.dni)) return toast('El DNI debe tener 8 números', 'error');
  if (!/^9\d{8}$/.test(d.celular)) return toast('El celular debe tener 9 números y empezar con 9', 'error');
  if (!claveValida(d.password)) return toast('La contraseña debe tener 8 caracteres o más, con letras y números', 'error');
  if (d.password !== d.password2) return toast('Las contraseñas no coinciden', 'error');
  ocupado(f, async () => {
    fijarMantener(false);
    const { data, error } = await sb.auth.signUp({
      email: d.email.trim(), password: d.password,
      options: { data: { dni: d.dni, nombres: d.nombres.trim(), apellidos: d.apellidos.trim(), celular: d.celular } },
    });
    if (error) throw error;
    if (!data.session) { toast('Cuenta creada. Ahora ingresa con tu correo y contraseña.'); $('#vLogin .tabs button').click(); return; }
    f.reset(); toast('Cuenta creada'); await cargar();
  });
};

$('#fRecuperar').onsubmit = e => {
  e.preventDefault();
  const f = e.target, d = datosForm(f);
  if (!claveValida(d.password)) return toast('La contraseña debe tener 8 caracteres o más, con letras y números', 'error');
  if (d.password !== d.password2) return toast('Las contraseñas no coinciden', 'error');
  ocupado(f, async () => {
    const r = await rpc('recuperar_cuenta', { p_email: d.email.trim(), p_codigo: d.codigo, p_nueva: d.password });
    if (r === 'espera') throw new Error('Demasiados intentos. Espera unos minutos.');
    if (r === 'clave_debil') throw new Error('La contraseña debe tener 8 caracteres o más, con letras y números');
    if (r !== 'ok') throw new Error('El correo o el código no son válidos, o el código ya venció.');
    fijarMantener(false);
    const { error } = await sb.auth.signInWithPassword({ email: d.email.trim(), password: d.password });
    if (error) throw error;
    f.reset(); toast('Contraseña cambiada'); await cargar();
  });
};

// ---------- vincular cuenta ----------
$('#fActivar').onsubmit = e => {
  e.preventDefault();
  const f = e.target, d = datosForm(f);
  ocupado(f, async () => {
    const r = await rpc('per_activar', { p_dni: d.dni.trim(), p_codigo: d.codigo });
    if (r === 'espera') throw new Error('Demasiados intentos. Espera 15 minutos.');
    if (r === 'ya_tienes_ficha') throw new Error('Tu cuenta ya está vinculada.');
    if (r !== 'ok') throw new Error('El DNI o el código no son válidos, o el código ya venció. Pide uno nuevo a RRHH.');
    toast('Cuenta activada'); f.reset(); await cargar();
  });
};
$('#fUnirme').onsubmit = e => {
  e.preventDefault();
  const f = e.target, d = datosForm(f);
  ocupado(f, async () => {
    const r = await rpc('per_unirme', { p_codigo: d.codigo, p_dni: d.dni.trim(), p_nombres: d.nombres, p_apellidos: d.apellidos });
    const msj = {
      espera: 'Demasiados intentos. Espera 15 minutos.', ya_tienes_ficha: 'Tu cuenta ya está vinculada.',
      dni_registrado: 'Ese DNI ya está registrado. Pide tu código personal a RRHH.',
      datos: 'Revisa tu DNI (8 números), nombres y apellidos.', invalido: 'El código de invitación no es válido o ya venció.',
    };
    if (r !== 'ok') throw new Error(msj[r] || 'No se pudo enviar la solicitud');
    toast('Solicitud enviada. RRHH la revisará.'); f.reset(); await cargar();
  });
};

// ---------- mi ficha ----------
async function cargarFicha() {
  miFicha = await rpc('per_mi_ficha');
  const f = miFicha;
  $('#fichaNombre').textContent = `${f.nombres} ${f.apellidos}`;
  $('#fichaSub').textContent = `DNI ${f.dni}`;
  $('#fichaEstado').innerHTML = chip(f.estado);
  $('#avisoPendiente').classList.toggle('oculto', f.estado !== 'pendiente');
  $('#fichaTrabajo').innerHTML = `<span>Bocamina</span><b>${esc(f.bocamina || 'Por asignar')}</b><span>Cargo</span><b>${esc(f.cargo || 'Por asignar')}</b><span>Área</span><b>${esc(f.area || 'Por asignar')}</b><span>Ingreso</span><b>${esc(fecha(f.fecha_ingreso) || 'Por registrar')}</b>`;
  const acepto = !!f.consentimiento_en;
  $('#pConsentimiento').classList.toggle('oculto', acepto);
  $('#fFicha').classList.toggle('oculto', !acepto);
  $('#pDocumentos').classList.toggle('oculto', !acepto);
  $('#pCuenta').classList.remove('oculto');
  pintarBocamina(f);
  if (acepto) {
    $$('#fFicha [name]').forEach(i => { i.value = f[i.name] ?? ''; });
    pintarMisDocs();
  }
}
async function pintarBocamina(f) {
  $('#pBocamina').classList.add('oculto'); $('#pSocio').classList.add('oculto');
  if (f.estado !== 'activo') return;
  try {
    if (esSocio) {
      const s = await rpc('per_socio_lista');
      $('#socioTitulo').textContent = 'Mi bocamina: ' + s.bocamina;
      $('#tablaSocio tbody').innerHTML = s.personal.map(p => `<tr>
        <td><b>${esc(p.nombre)}</b>${p.celular ? `<br><small class="nota">${esc(p.celular)}</small>` : ''}${p.estado !== 'activo' ? '<br>' + chip(p.estado) : ''}</td>
        <td>${esc(p.dni)}</td><td>${esc(p.cargo || '')}</td>
        <td>${vencimiento('Examen', p.examen_medico_vence) || ''}${vencimiento('SCTR', p.sctr_vence) || ''}${!p.examen_medico_vence && !p.sctr_vence ? '<small class="nota">Sin datos</small>' : ''}</td>
        <td>${esc(p.grupo_sanguineo || '-')}${p.alergias ? `<br><small>${esc(p.alergias)}</small>` : ''}</td>
        <td>${p.emergencia_nombre ? `${esc(p.emergencia_nombre)}${p.emergencia_parentesco ? ' (' + esc(p.emergencia_parentesco) + ')' : ''}<br><small>${esc(p.emergencia_celular || '')}</small>` : '-'}</td></tr>`).join('')
        || '<tr><td colspan="6" class="vacio">Sin personal registrado</td></tr>';
      $('#pSocio').classList.remove('oculto');
      return;
    }
    const b = await rpc('per_mi_bocamina');
    if (!b) return;
    $('#bocaTitulo').textContent = 'Mi bocamina: ' + b.bocamina;
    $('#bocaSocio').textContent = b.socio ? 'Socio: ' + b.socio : '';
    $('#bocaCompaneros').innerHTML = b.companeros.map(c => `<div class="item"><b>${esc(c.nombre)}</b> <small class="nota">${esc(c.cargo || '')}</small></div>`).join('') || '<p class="nota">Todavía no hay compañeros registrados.</p>';
    $('#pBocamina').classList.remove('oculto');
  } catch (e) { toast(msgError(e), 'error'); }
}
$('#txtConsentimiento').textContent = TEXTO_CONSENTIMIENTO;
$('#btnConsentir').onclick = () => {
  if (!$('#chkConsentimiento').checked) return toast('Marca la casilla para continuar', 'error');
  ocupado($('#pConsentimiento'), async () => {
    await rpc('per_dar_consentimiento', { p_version: VERSION_CONSENTIMIENTO });
    await cargarFicha();
  });
};
$('#fFicha').onsubmit = e => {
  e.preventDefault();
  const f = e.target, d = datosForm(f);
  for (const k of ['celular', 'emergencia_celular']) if (d[k] && !/^9\d{8}$/.test(d[k].replace(/\D/g, ''))) return toast(`${ETIQUETAS[k]}: 9 números y empieza con 9`, 'error');
  if (d.cci && !/^\d{20}$/.test(d.cci.replace(/\D/g, ''))) return toast('El CCI debe tener 20 números', 'error');
  if (d.cuspp && !/^[A-Za-z0-9]{12}$/.test(d.cuspp)) return toast('El CUSPP tiene 12 caracteres', 'error');
  const cambios = {};
  for (const [k, v] of Object.entries(d)) if ((miFicha[k] ?? '') !== v) cambios[k] = v;
  if (!Object.keys(cambios).length) return toast('No hay cambios');
  ocupado(f, async () => {
    await rpc('per_guardar_mi_ficha', { p: cambios });
    toast('Datos guardados'); await cargarFicha();
  });
};

function tarjetasDocs(cont, archivos, puedeSubir, alSubir) {
  cont.innerHTML = Object.entries(DOCS).map(([tipo, info]) => {
    const lista = archivos.filter(a => a.tipo === tipo);
    const ult = lista[0];
    return `<div class="doc" data-tipo="${tipo}">
      <b>${esc(info.t)}</b>
      ${info.img && ult && ult.mime.startsWith('image/') ? `<img alt="${esc(info.t)}" data-ruta="${esc(ult.ruta)}">` : ''}
      <span class="estado ${ult ? 'ok' : ''}">${ult ? (info.varios ? `${lista.length} subido(s)` : 'Subido el ' + esc(fecha(ult.subido_en))) : 'Falta subir'}</span>
      <div class="acc">${lista.slice(0, info.varios ? 10 : 1).map((a, i) => `<button type="button" class="btn chico sec" data-abrir="${a.id}">${info.varios ? 'Ver ' + (lista.length - i) : 'Ver'}</button>`).join('')}</div>
      ${puedeSubir ? `<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" aria-label="Subir ${esc(info.t)}">
      <button type="button" class="btn chico" data-subir>${ult && !info.varios ? 'Reemplazar' : 'Subir'}</button>` : ''}
    </div>`;
  }).join('');
  $$('[data-abrir]', cont).forEach(b => b.onclick = () => abrirDocumento(Number(b.dataset.abrir)));
  $$('img[data-ruta]', cont).forEach(async img => { try { img.src = await enlaceFirmado(img.dataset.ruta); } catch { img.remove(); } });
  $$('[data-subir]', cont).forEach(b => b.onclick = () => {
    const caja = b.closest('.doc'), file = $('input[type=file]', caja).files[0];
    if (!file) return toast('Primero elige el archivo', 'error');
    ocupado(caja, async () => { await alSubir(caja.dataset.tipo, file); toast('Documento subido'); });
  });
}
function pintarMisDocs() {
  const activo = miFicha.estado === 'activo';
  tarjetasDocs($('#misDocs'), miFicha.archivos || [], activo, async (tipo, file) => {
    await subirDocumento(miFicha.id, tipo, file);
    await cargarFicha();
  });
}

$('#fCambiar').onsubmit = e => {
  e.preventDefault();
  const f = e.target, d = datosForm(f);
  if (!claveValida(d.password)) return toast('La nueva contraseña debe tener 8 caracteres o más, con letras y números', 'error');
  if (d.password !== d.password2) return toast('Las contraseñas no coinciden', 'error');
  ocupado(f, async () => {
    const r = await rpc('cambiar_mi_clave', { p_actual: d.actual, p_nueva: d.password, p_cerrar_otras: true });
    if (r === 'actual_incorrecta') throw new Error('La contraseña actual no es correcta');
    if (r === 'espera') throw new Error('Demasiados intentos. Espera 15 minutos.');
    if (r !== 'ok') throw new Error('La nueva contraseña no es válida');
    f.reset(); ocultarClaves(f); toast('Contraseña cambiada');
  });
};

// ---------- selector ----------
$$('#vSelector button').forEach(b => b.onclick = async () => {
  $$('#vSelector button').forEach(x => x.classList.toggle('sec', x !== b));
  const panel = b.dataset.vista === 'panel';
  $('#vPanel').classList.toggle('oculto', !panel);
  $('#vFicha').classList.toggle('oculto', panel);
  if (!panel) await ocupado($('#vFicha'), cargarFicha);
});

// ---------- panel de autoridades ----------
let panelListo = false, filasPersonal = [];
function iniciarPanel() {
  $('#panelRol').textContent = 'Tu rol: ' + ROLES[rol] + (rol === 'ssoma' ? '. Ves datos de salud, emergencia, DNI y documentos de seguridad. No ves pagos.' : rol === 'rrhh' ? '. Ves datos, pagos y documentos del personal, sin datos de salud.' : '. Ves toda la información.');
  $$('#tabsPanel button').forEach(b => b.classList.toggle('oculto', !!b.dataset.roles && !b.dataset.roles.split(',').includes(rol)));
  if (panelListo) return; panelListo = true;
  $$('#tabsPanel button').forEach(b => b.onclick = () => {
    $$('#tabsPanel button').forEach(x => x.classList.toggle('act', x === b));
    $$('[data-pp]').forEach(p => p.classList.toggle('oculto', p.dataset.pp !== b.dataset.p));
    ({ lista: cargarLista, bocaminas: cargarBocaminas, invitacion: cargarInvitacion, permisos: cargarPermisos, bitacora: cargarBitacora }[b.dataset.p] || (() => {}))();
  });
  let t; $('#txtBuscar').oninput = () => { clearTimeout(t); t = setTimeout(cargarLista, 300); };
  cargarLista();
}
async function cargarLista() {
  await ocupado($('[data-pp=lista]'), async () => {
    filasPersonal = await rpc('per_lista', { p_buscar: $('#txtBuscar').value });
    $('#cuenta').textContent = filasPersonal.length + ' trabajador(es)';
    const tb = $('#tablaPersonal tbody');
    tb.innerHTML = filasPersonal.length ? filasPersonal.map(r => `<tr data-id="${r.id}">
      <td><b>${esc(r.nombre)}</b>${r.area ? `<br><small class="nota">${esc(r.area)}</small>` : ''}</td>
      <td>${esc(r.dni)}</td><td>${esc(r.bocamina || '')}${r.es_socio ? '<br><span class="chip azul">Socio</span>' : ''}</td><td>${esc(r.cargo || '')}</td><td>${chip(r.estado)}</td><td>${r.docs}</td>
      <td>${vencimiento('Examen', r.examen_medico_vence)}${vencimiento('SCTR', r.sctr_vence)}</td></tr>`).join('')
      : '<tr><td colspan="7" class="vacio">Sin resultados</td></tr>';
    $$('tr[data-id]', tb).forEach(tr => tr.onclick = () => abrirFicha(Number(tr.dataset.id)));
  });
}

async function abrirFicha(id) {
  await ocupado($('#vPanel'), async () => {
    const f = await rpc('per_ficha', { p_id: id });
    fichaAbierta = f;
    $('#mfNombre').textContent = `${f.apellidos}, ${f.nombres}`;
    $('#mfSub').innerHTML = `DNI ${esc(f.dni)}${f.es_socio_de ? ' · Socio de ' + esc(f.es_socio_de) : ''} · ${chip(f.estado)} · ${f.tiene_cuenta ? 'con cuenta' : 'sin cuenta todavía'}`;
    const puedeGestionar = rol === 'gerente' || rol === 'rrhh';
    const acc = [];
    if (puedeGestionar) {
      if (f.estado === 'pendiente') acc.push(['Aprobar', 'aprobar', '']);
      if (f.estado === 'preinscrito') acc.push(['Generar código personal', 'codigo', 'azul']);
      if (f.tiene_cuenta && f.estado !== 'baja') acc.push(['Código para recuperar contraseña', 'recuperar', 'sec']);
      acc.push(['Editar cargo y datos de trabajo', 'editar', 'sec']);
      acc.push(['Cambiar bocamina', 'bocamina', 'sec']);
      if (rol === 'gerente' && f.estado !== 'baja' && f.bocamina && !f.es_socio_de) acc.push(['Nombrar socio de su bocamina', 'socio', 'sec']);
      if (rol === 'gerente' && f.es_socio_de) acc.push(['Quitar como socio', 'quitarsocio', 'sec']);
      acc.push(f.estado === 'baja' ? ['Reactivar', 'reactivar', 'sec'] : ['Dar de baja', 'baja', 'rojo']);
    }
    $('#mfAcciones').innerHTML = acc.map(([t, a, c]) => `<button class="btn chico ${c}" data-acc="${a}">${t}</button>`).join('');
    $$('#mfAcciones [data-acc]').forEach(b => b.onclick = () => accionFicha(b.dataset.acc));
    const grupos = GRUPOS.map(([titulo, campos]) => {
      const vis = campos.filter(k => k in f && (k !== 'motivo_baja' || f.motivo_baja));
      if (!vis.length) return '';
      return `<div class="grupo"><h3>${titulo}</h3><div class="datos">${vis.map(k => {
        let v = f[k];
        if (k === 'consentimiento_en') v = v ? fechaHora(v) + ' (' + (f.consentimiento_version || '') + ')' : 'Todavía no';
        else if (/fecha|vence/.test(k)) v = fecha(v);
        return `<span>${esc(ETIQUETAS[k] || k)}</span><b>${esc(v || '-')}</b>`;
      }).join('')}</div></div>`;
    }).join('');
    $('#mfCuerpo').innerHTML = grupos + `<div class="grupo"><h3>Documentos</h3><div class="docs" id="mfDocs"></div></div>`;
    const permitidos = { gerente: Object.keys(DOCS), rrhh: ['foto', 'dni_frente', 'dni_reverso', 'sctr', 'certificado'], ssoma: ['foto', 'dni_frente', 'dni_reverso', 'examen_medico', 'sctr', 'certificado'] }[rol];
    const cont = $('#mfDocs');
    tarjetasDocs(cont, f.archivos || [], puedeGestionar && f.estado !== 'baja', async (tipo, file) => {
      await subirDocumento(f.id, tipo, file); await abrirFicha(f.id);
    });
    $$('.doc', cont).forEach(d => { if (!permitidos.includes(d.dataset.tipo)) d.remove(); });
    abrirModal('#mFicha');
  });
}
async function accionFicha(a) {
  const f = fichaAbierta, caja = $('#mFicha .caja');
  await ocupado(caja, async () => {
    if (a === 'aprobar') { await rpc('per_cambiar_estado', { p_id: f.id, p_estado: 'activo' }); toast('Solicitud aprobada'); }
    if (a === 'reactivar') { await rpc('per_cambiar_estado', { p_id: f.id, p_estado: 'activo' }); toast('Reactivado'); }
    if (a === 'baja') {
      const m = prompt('Motivo de la baja (por ejemplo: fin de contrato)');
      if (!m) return;
      await rpc('per_cambiar_estado', { p_id: f.id, p_estado: 'baja', p_motivo: m }); toast('Dado de baja');
    }
    if (a === 'codigo') {
      const c = await rpc('per_generar_codigo', { p_id: f.id });
      verCodigo('Código personal de ' + f.nombres, c, `Entrégaselo en persona. Vale 7 días y una sola vez. El trabajador entra a emicoh.github.io/personal, crea su cuenta y escribe su DNI (${f.dni}) y este código.`);
      return;
    }
    if (a === 'recuperar') {
      const c = await rpc('per_codigo_recuperacion', { p_id: f.id });
      verCodigo('Código para recuperar contraseña', c, 'Verifica su DNI en persona antes de entregarlo. Vale 30 minutos y una sola vez. Lo escribe en "Olvidé mi contraseña".');
      return;
    }
    if (a === 'bocamina') {
      const bs = await rpc('per_bocaminas');
      const n = prompt('Escribe el nombre de la bocamina (vacío para quitarla):\n' + bs.map(b => b.nombre).join(', '), f.bocamina || '');
      if (n === null) return;
      const b = bs.find(x => x.nombre === n.trim().toUpperCase());
      if (n.trim() && !b) throw new Error('No existe una bocamina con ese nombre');
      await rpc('per_asignar_bocamina', { p_id: f.id, p_bocamina: b ? b.id : null }); toast('Bocamina actualizada');
    }
    if (a === 'socio' || a === 'quitarsocio') {
      const bs = await rpc('per_bocaminas');
      const b = bs.find(x => x.nombre === (a === 'socio' ? f.bocamina : f.es_socio_de));
      if (!b) throw new Error('Bocamina no encontrada');
      if (a === 'socio' && !confirm(`${f.nombres} ${f.apellidos} será socio de ${b.nombre} y verá los datos básicos, vencimientos, salud y emergencia de esa bocamina. ¿Continuar?`)) return;
      if (a === 'quitarsocio' && !confirm(`¿Quitar a ${f.nombres} ${f.apellidos} como socio de ${b.nombre}?`)) return;
      await rpc('per_asignar_socio', { p_bocamina: b.id, p_personal: a === 'socio' ? f.id : null }); toast('Listo');
    }
    if (a === 'editar') {
      const cargo = prompt('Cargo', f.cargo || ''); if (cargo === null) return;
      const area = prompt('Área', f.area || ''); if (area === null) return;
      const ing = prompt('Fecha de ingreso (AAAA-MM-DD)', f.fecha_ingreso || ''); if (ing === null) return;
      if (ing && !/^\d{4}-\d{2}-\d{2}$/.test(ing)) throw new Error('Fecha con formato AAAA-MM-DD');
      await rpc('per_editar_trabajo', { p_id: f.id, p: { cargo, area, fecha_ingreso: ing } }); toast('Datos de trabajo guardados');
    }
    await abrirFicha(f.id); cargarLista();
  });
}

$('#fAlta').onsubmit = e => {
  e.preventDefault();
  const f = e.target, d = datosForm(f);
  if (!/^\d{8}$/.test(d.dni)) return toast('El DNI debe tener 8 números', 'error');
  ocupado(f, async () => {
    const id = await rpc('per_preinscribir', { p_dni: d.dni, p_nombres: d.nombres, p_apellidos: d.apellidos, p_cargo: d.cargo, p_area: d.area, p_fecha_ingreso: d.fecha_ingreso || null });
    const c = await rpc('per_generar_codigo', { p_id: id });
    verCodigo(`Código personal de ${d.nombres.trim()}`, c, `Entrégaselo en persona. Vale 7 días y una sola vez. El trabajador entra a emicoh.github.io/personal, crea su cuenta y escribe su DNI (${d.dni}) y este código.`);
    f.reset();
  });
};

async function cargarBocaminas() {
  $('#fBocamina').classList.toggle('oculto', rol !== 'gerente');
  await ocupado($('[data-pp=bocaminas]'), async () => {
    const l = await rpc('per_bocaminas');
    $('#tablaBocaminas tbody').innerHTML = l.map(b => `<tr data-boca="${esc(b.nombre)}"><td><b>${esc(b.nombre)}</b></td>
      <td>${esc(b.socio_nombre || '-')}${b.socio_id ? (b.socio_cuenta ? ' <span class="chip verde">con cuenta</span>' : ' <span class="chip amarillo">sin cuenta</span>') : ' <small class="nota">(sin nombrar)</small>'}</td>
      <td>${b.personas}</td></tr>`).join('') || '<tr><td colspan="3" class="vacio">Sin bocaminas</td></tr>';
    $$('tr[data-boca]', $('#tablaBocaminas')).forEach(tr => tr.onclick = () => {
      $('#txtBuscar').value = tr.dataset.boca; $('#tabsPanel button[data-p=lista]').click();
    });
  });
}
$('#fBocamina').onsubmit = e => {
  e.preventDefault();
  const f = e.target, d = datosForm(f);
  ocupado(f, async () => { await rpc('per_nueva_bocamina', { p_nombre: d.nombre, p_socio_nombre: d.socio }); toast('Bocamina agregada'); f.reset(); cargarBocaminas(); });
};

async function cargarInvitacion() {
  await ocupado($('[data-pp=invitacion]'), async () => {
    const i = await rpc('per_info_invitacion');
    $('#infoInvitacion').innerHTML = i.activa ? `Hay un código activo que vence el <b>${esc(fechaHora(i.vence_en))}</b>. Por seguridad no se puede volver a mostrar: si lo perdiste, genera uno nuevo.` : 'No hay un código de invitación activo.';
  });
}
$('#btnInvitacion').onclick = () => ocupado($('[data-pp=invitacion]'), async () => {
  const c = await rpc('per_nueva_invitacion', { p_dias: Number($('#diasInvitacion').value) || 7 });
  verCodigo('Código de invitación', c, 'Compártelo solo con trabajadores de la empresa (por ejemplo, en una charla). El código anterior deja de funcionar. Cada solicitud debe aprobarse en la lista del personal.');
  cargarInvitacion();
});
$('#btnAnularInv').onclick = () => ocupado($('[data-pp=invitacion]'), async () => {
  if (!confirm('¿Anular el código de invitación actual?')) return;
  await rpc('per_anular_invitacion'); toast('Código anulado'); cargarInvitacion();
});

async function cargarPermisos() {
  await ocupado($('[data-pp=permisos]'), async () => {
    const l = await rpc('per_autoridades');
    $('#listaPermisos').innerHTML = l.map(a => `<div class="item"><div class="top"><div><b>${esc(a.nombre)}</b><br><small class="nota">${esc(a.email)}</small></div>
      <div><span class="chip azul">${esc(ROLES[a.rol])}</span> ${a.usuario_id === usuario.id ? '<small class="nota">(tú)</small>' : `<button class="btn chico rojo" data-quitar="${a.usuario_id}">Quitar</button>`}</div></div></div>`).join('');
    $$('[data-quitar]').forEach(b => b.onclick = () => ocupado($('[data-pp=permisos]'), async () => {
      if (!confirm('¿Quitar el permiso a esta persona?')) return;
      await rpc('per_quitar_rol', { p_usuario: b.dataset.quitar }); toast('Permiso quitado'); cargarPermisos();
    }));
  });
}
$('#fPermiso').onsubmit = e => {
  e.preventDefault();
  const f = e.target, d = datosForm(f);
  ocupado(f, async () => {
    await rpc('per_dar_rol', { p_email: d.email.trim(), p_rol: d.rol });
    toast('Permiso asignado'); f.reset(); cargarPermisos();
  });
};

const ACCIONES = {
  'ficha:vista': 'Vio la ficha', 'archivo:visto': 'Abrió un documento', 'archivo:subido': 'Subió un documento',
  'ficha:editada_por_trabajador': 'El trabajador editó sus datos', 'ficha:editada_por_autoridad': 'Editó datos de trabajo',
  'ficha:consentimiento': 'Aceptó el uso de datos', 'ficha:activada_con_codigo': 'Activó su cuenta con código',
  'ficha:solicitud_con_invitacion': 'Pidió ingreso con invitación', 'ficha:preinscrita': 'Registró a un trabajador',
  'ficha:activo': 'Aprobó o reactivó', 'ficha:baja': 'Dio de baja', 'ficha:preinscrito': 'Reactivó (sin cuenta)',
  'codigo:emitido': 'Generó código personal', 'codigo:fallido': 'Código personal equivocado',
  'invitacion:nueva': 'Generó código de invitación', 'invitacion:anulada': 'Anuló la invitación', 'invitacion:fallida': 'Invitación equivocada',
  'recuperacion:codigo_emitido': 'Generó código de recuperación', 'datos:exportados': 'Descargó copia de los datos',
  'permiso:gerente': 'Dio permiso de gerencia', 'permiso:rrhh': 'Dio permiso de RRHH', 'permiso:ssoma': 'Dio permiso de SSOMA', 'permiso:quitado': 'Quitó un permiso',
  'socio:vio_bocamina': 'El socio vio su bocamina', 'ficha:bocamina': 'Cambió de bocamina', 'bocamina:socio': 'Nombró o quitó socio', 'bocamina:nueva': 'Agregó una bocamina',
};
const DOC_NOMBRE = Object.fromEntries(Object.entries(DOCS).map(([k, v]) => [k, v.t]));
async function cargarBitacora() {
  await ocupado($('[data-pp=bitacora]'), async () => {
    const l = await rpc('per_ver_bitacora', { p_limite: 300 });
    $('#tablaBitacora tbody').innerHTML = l.map(b => `<tr><td>${esc(fechaHora(b.fecha))}</td><td>${esc(b.quien)}</td>
      <td>${esc(ACCIONES[b.accion] || b.accion)}${b.detalle?.tipo ? ': ' + esc(DOC_NOMBRE[b.detalle.tipo] || b.detalle.tipo) : ''}${b.detalle?.campos ? ': ' + esc(b.detalle.campos.map(c => ETIQUETAS[c] || c).join(', ')) : ''}${b.detalle?.rol ? ' (' + esc(ROLES[b.detalle.rol] || b.detalle.rol) + ')' : ''}</td>
      <td>${esc(b.trabajador || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="vacio">Sin registros</td></tr>';
  });
}
$('#btnBitacora').onclick = cargarBitacora;
$('#btnExportar').onclick = () => ocupado($('[data-pp=bitacora]'), async () => {
  if (!confirm('Se descargará un archivo con los datos de todo el personal. Guárdalo en un lugar seguro y no lo compartas. ¿Continuar?')) return;
  const filas = await rpc('per_exportar');
  const cols = ['id', 'estado', 'bocamina', 'dni', 'apellidos', 'nombres', 'fecha_nacimiento', 'procedencia', 'estado_civil', 'celular', 'direccion', 'cargo', 'area', 'fecha_ingreso',
    'grupo_sanguineo', 'alergias', 'emergencia_nombre', 'emergencia_parentesco', 'emergencia_celular', 'examen_medico_vence', 'sctr_vence',
    'banco', 'cuenta', 'cci', 'sistema_pension', 'cuspp', 'consentimiento_en', 'motivo_baja'];
  const celda = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const csv = '﻿' + [cols.join(';'), ...filas.map(f => cols.map(c => celda(f[c])).join(';'))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `personal-emicoh-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

// ---------- general ----------
$$('[data-cerrar]').forEach(b => b.onclick = () => cerrarModal(b.dataset.cerrar));
$$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) cerrarModal('#' + m.id); }));
addEventListener('keydown', e => { if (e.key === 'Escape') $$('.modal.abierto').forEach(m => cerrarModal('#' + m.id)); });
mejorarClaves();
$('#lgEmail').value = correoRecordado();
$('#lgMantener').checked = mantenerSesion() && !!correoRecordado();
vigilarInactividad(15, () => { if (usuario) { toast('Se cerró tu sesión por inactividad', 'error'); salir(); } });
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT' && usuario) location.reload(); });
cargar();
