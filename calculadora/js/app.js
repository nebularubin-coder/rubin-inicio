(function () {
  const { MONEDAS, calcular, leerNumero, costoUnitario } = window.Calculo;
  const Datos = window.Datos;
  const main = document.getElementById('pantalla');
  const migas = document.getElementById('migas');
  const aviso = document.getElementById('aviso');
  const dialogo = document.getElementById('dialogo');

  let datos = null;       // lo último leído de la base
  let usuario = null;     // { email, editor }; la base vuelve a verificar cada cambio
  let proveedorId = null;
  let solapa = 'calcular';
  let deposito = '';       // filtro de Stock e Historial; vacío = todos
  let libroFiltro = '';    // filtro del Historial
  let ficha = null;        // libro abierto para editar
  let vista = 'calculadora';
  let borrador = null;    // configuración en edición
  let editando = null;    // id del proveedor abierto en configuración
  let actualizarResultado = () => {};
  const formularios = {}; // lo tipeado en cada proveedor

  // Crea elementos sin innerHTML: los textos cargados nunca se interpretan como código.
  function h(etiqueta, atributos, ...hijos) {
    const el = document.createElement(etiqueta);
    for (const [k, v] of Object.entries(atributos || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...hijos.flat(Infinity).filter((x) => x != null && x !== false));
    return el;
  }

  const numero = (n) => new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  const plata = (moneda, n) => moneda + ' ' + numero(n);
  const aTexto = (n) => (n == null || n === '' ? '' : String(n).replace('.', ','));
  const fila = (rotulo, control) => h('label', { class: 'fila' }, h('span', null, rotulo), control);
  const grupo = (titulo, ...filas) => [titulo && h('h2', null, titulo), h('div', { class: 'grupo' }, ...filas)];
  const boton = (texto, onclick, clase = '') => h('button', { type: 'button', class: clase, onclick }, texto);
  const selector = (opciones, valor, onchange, atributos = {}) =>
    h('select', { ...atributos, onchange: (e) => onchange(e.target.value) },
      opciones.map((o) => h('option', { value: o.valor ?? o, selected: (o.valor ?? o) === valor }, o.texto ?? o)));
  const campo = (valor, oninput, atributos = {}) =>
    h('input', { inputmode: 'decimal', autocomplete: 'off', value: valor, oninput: (e) => oninput(e.target.value), ...atributos });
  const casilla = (valor, onchange) =>
    h('input', { type: 'checkbox', class: 'interruptor', checked: valor, onchange: (e) => onchange(e.target.checked) });

  function avisar(texto, esError) {
    aviso.textContent = texto;
    aviso.className = 'visible' + (esError ? ' error' : '');
    clearTimeout(avisar.t);
    avisar.t = setTimeout(() => (aviso.className = ''), esError ? 5000 : 1800);
  }

  async function copiar(texto, detalle) {
    try {
      await navigator.clipboard.writeText(texto);
      avisar(detalle || 'Copiado: ' + texto);
    } catch {
      avisar('No se pudo copiar', true);
    }
  }

  function hoja(titulo, filas, textoAccion, accion) {
    const error = h('p', { class: 'error-texto' });
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const enviar = form.querySelector('[type=submit]');
        enviar.disabled = true;
        error.textContent = '';
        try {
          await accion();
          dialogo.close();
        } catch (err) {
          error.textContent = err.message;
        }
        enviar.disabled = false;
      },
    },
      h('h2', null, titulo), h('div', { class: 'grupo' }, filas), error,
      h('div', { class: 'acciones' },
        boton('Cancelar', () => dialogo.close()),
        h('button', { type: 'submit', class: 'principal' }, textoAccion)));
    dialogo.replaceChildren(form);
    dialogo.showModal();
  }

  const puedeEditar = () => Boolean(usuario && usuario.editor);

  function conPermiso(seguir) {
    if (puedeEditar()) return seguir();
    avisar('Tu usuario solo puede consultar', true);
  }

  // ---------- Stock ----------

  function resumenStock(proveedor, conEliminados) {
    const movs = datos.movimientos.filter((m) => !m.anulado && m.proveedor_id === proveedor.id);
    return datos.libros.map((libro) => {
      const propios = movs.filter((m) => m.libro_id === libro.id);
      const porDeposito = {};
      for (const m of propios) {
        if (m.cantidad) porDeposito[m.deposito] = (porDeposito[m.deposito] || 0) + m.cantidad;
      }
      const costo = costoUnitario(propios);
      const total = Object.values(porDeposito).reduce((a, b) => a + b, 0);
      return { ...libro, porDeposito, total, costo, hay: propios.length > 0 };
    }).filter((l) => l.hay && (conEliminados || !l.eliminado)).sort((a, b) => a.titulo.localeCompare(b.titulo, 'es'));
  }

  function hojaMovimiento(proveedor, sumar, libro) {
    const depositos = datos.config.depositos || [];
    const conStock = libro && depositos.find((d) => libro.porDeposito[d] > 0);
    const preferido = deposito && (sumar || libro?.porDeposito[deposito] > 0) ? deposito : '';
    const f = { titulo: libro ? libro.titulo : '', deposito: preferido || (!sumar && conStock) || depositos[0], cantidad: '', costo: '' };
    const unitario = h('p', { class: 'nota' });
    const calcularUnitario = () => {
      const c = leerNumero(f.cantidad), t = leerNumero(f.costo);
      unitario.textContent = c > 0 && t > 0 ? 'Costo unitario: ' + plata(proveedor.monedaEntrada, t / c) : '';
    };
    hoja(!libro ? 'Libro nuevo' : sumar ? 'Cargar compra' : 'Sacar del stock', [
      libro
        ? h('div', { class: 'fila' }, h('span', null, 'Libro'), h('strong', { class: 'fijo' }, libro.titulo))
        : fila('Título', campo('', (v) => (f.titulo = v), { inputmode: 'text', required: true })),
      fila('Depósito', selector(depositos, f.deposito, (v) => (f.deposito = v))),
      fila('Cantidad', campo('', (v) => { f.cantidad = v; calcularUnitario(); }, { inputmode: 'numeric', required: true })),
      sumar && fila('Precio total ' + proveedor.monedaEntrada, campo('', (v) => { f.costo = v; calcularUnitario(); }, { required: true })),
      sumar && unitario,
    ], sumar ? 'Sumar al stock' : 'Restar del stock', async () => {
      const cantidad = leerNumero(f.cantidad);
      if (!Number.isInteger(cantidad) || cantidad < 1) throw new Error('La cantidad tiene que ser un número entero');
      const costo = sumar ? leerNumero(f.costo) : null;
      if (sumar && !(costo > 0)) throw new Error('Cargá el precio total de la compra');
      if (!f.titulo.trim()) throw new Error('Escribí el título');
      if (!libro && resumenStock(proveedor).some((l) => l.titulo.toLowerCase() === f.titulo.trim().toLowerCase())) {
        throw new Error('Ese libro ya existe. Cancelá y usá “+ Sumar” en su tarjeta.');
      }
      await Datos.registrarMovimiento({
        proveedor_id: proveedor.id, titulo: f.titulo.trim(), deposito: f.deposito,
        cantidad: sumar ? cantidad : -cantidad, costo_total: costo,
      });
      await refrescar();
      avisar('Stock actualizado');
    });
  }

  function filtroDepositos() {
    const depositos = datos.config.depositos || [];
    if (!depositos.includes(deposito)) deposito = '';
    return [
      h('div', { class: 'filtros', role: 'group', 'aria-label': 'Depósito' },
        [['', 'Todos'], ...depositos.map((d) => [d, d])].map(([v, t]) =>
          h('button', { type: 'button', 'aria-pressed': String(v === deposito), onclick: () => { deposito = v; pintar(); } }, t)),
        puedeEditar() && boton('+ Nuevo depósito', () => conPermiso(hojaDeposito), 'nuevo')),
      puedeEditar() && deposito && boton('Cambiar nombre de ' + deposito, () => conPermiso(() => hojaRenombrar(deposito)), 'enlace'),
    ];
  }

  function anular(movimiento) {
    conPermiso(() => hoja('Anular movimiento', [h('p', { class: 'nota' },
      'Deja de contar para el stock y el costo. Queda visible como anulado.')], 'Anular', async () => {
      await Datos.anularMovimiento(movimiento.id);
      await refrescar();
      avisar('Movimiento anulado');
    }));
  }

  function pintarHistorial(proveedor) {
    const libros = resumenStock(proveedor, true);
    if (!libros.some((l) => l.id === libroFiltro)) libroFiltro = '';
    const titulos = Object.fromEntries(libros.map((l) => [l.id, l.titulo + (l.eliminado ? ' (eliminado)' : '')]));
    const eliminados = new Set(libros.filter((l) => l.eliminado).map((l) => l.id));
    const filtro = filtroDepositos();
    const movs = datos.movimientos.filter((m) => m.proveedor_id === proveedor.id &&
      (!deposito || m.deposito === deposito) && (!libroFiltro || m.libro_id === libroFiltro)).reverse();
    return [
      filtro,
      h('div', { class: 'grupo' }, fila('Libro', selector(
        [{ valor: '', texto: 'Todos los libros' }, ...libros.map((l) => ({ valor: l.id, texto: titulos[l.id] }))],
        libroFiltro, (v) => { libroFiltro = v; pintar(); }))),
      !movs.length && h('p', { class: 'nota' }, 'No hay movimientos con este filtro.'),
      movs.length && h('div', { class: 'grupo' }, movs.map((m) => {
        const tipo = !m.cantidad ? 'costo' : m.cantidad > 0 ? 'entra' : 'sale';
        const que = !m.cantidad ? 'Costo corregido' : m.costo_total != null ? 'Compra' : m.cantidad > 0 ? 'Ajuste' : 'Salida';
        const importe = m.costo_total == null ? '' : ' · ' + (m.cantidad ? 'total ' : '') + plata(proveedor.monedaEntrada, Number(m.costo_total));
        return h('div', { class: 'fila movimiento' + (m.anulado ? ' anulado' : '') },
          h('b', { class: 'cambio ' + tipo }, m.cantidad ? (m.cantidad > 0 ? '+' : '−') + Math.abs(m.cantidad) : '$'),
          h('span', { class: 'detalle' }, titulos[m.libro_id],
            h('small', null, [que + importe, m.deposito, new Date(m.creado).toLocaleDateString('es-AR')].filter(Boolean).join(' · '))),
          m.anulado ? h('small', null, 'Anulado') : puedeEditar() && !eliminados.has(m.libro_id) && boton('Anular', () => anular(m), 'enlace peligro'));
      })),
    ];
  }

  const precioDe = (proveedor, costo, ops) => calcular({
    proveedor: { ...proveedor, envioGratis: null }, opsExtra: ops, cotizaciones: datos.config.cotizaciones,
    monedaEntrada: proveedor.monedaEntrada, monedaSalida: proveedor.monedaSalida, precio: costo, cantidad: 1,
  }).libro;

  function abrirLibro(proveedor, libro) {
    const costo = aTexto(Math.round(libro.costo * 100) / 100);
    ficha = {
      proveedorId: proveedor.id, libroId: libro.id, original: libro.titulo, titulo: libro.titulo,
      costo, costoInicial: costo, cantidades: {},
      actuales: libro.porDeposito,
      ops: structuredClone(proveedor.opsPorLibro?.[libro.id] || []),
    };
    ficha.opsIniciales = JSON.stringify(ficha.ops);
    vista = 'libro';
    pintar();
    window.scrollTo(0, 0);
  }

  function salirLibro() {
    vista = 'calculadora';
    ficha = null;
    pintar();
  }

  async function guardarLibro() {
    try {
      const cantidades = {};
      for (const [d, v] of Object.entries(ficha.cantidades)) {
        const n = leerNumero(v);
        if (!Number.isInteger(n)) throw new Error('Las unidades tienen que ser números enteros');
        cantidades[d] = n;
      }
      const cambioCosto = ficha.costo !== ficha.costoInicial;
      const costo = cambioCosto ? leerNumero(ficha.costo) : null;
      if (cambioCosto && !(costo > 0)) throw new Error('El costo tiene que ser mayor a cero');
      if (!ficha.titulo.trim()) throw new Error('Escribí el título');
      await Datos.editarLibro({
        proveedor_id: ficha.proveedorId, libro_id: ficha.libroId, titulo: ficha.titulo.trim(), costo, cantidades,
      });
      if (JSON.stringify(ficha.ops) !== ficha.opsIniciales) {
        const config = (await Datos.leer()).config;
        const proveedor = config.proveedores.find((p) => p.id === ficha.proveedorId);
        proveedor.opsPorLibro = { ...proveedor.opsPorLibro, [ficha.libroId]: ficha.ops };
        await Datos.guardarConfig(config);
      }
      datos = completar(await Datos.leer());
      salirLibro();
      avisar('Libro guardado');
    } catch (e) {
      avisar(e.message, true);
    }
  }

  // La compra unitaria más alta que se pagó; no cuenta las anuladas ni las correcciones de costo.
  function compraMasCara(proveedor, libroId) {
    return datos.movimientos
      .filter((m) => !m.anulado && m.libro_id === libroId && m.proveedor_id === proveedor.id && m.cantidad > 0 && m.costo_total != null)
      .map((m) => ({ unitario: Number(m.costo_total) / m.cantidad, cantidad: m.cantidad, fecha: m.creado }))
      .reduce((mayor, c) => (!mayor || c.unitario > mayor.unitario ? c : mayor), null);
  }

  function hojaEliminar() {
    const libroId = ficha.libroId;
    const unidades = Object.values(ficha.actuales).reduce((s, n) => s + n, 0);
    hoja('Eliminar “' + ficha.original + '”', [
      h('p', { class: 'error-texto' }, 'Esto no se puede deshacer.'),
      h('p', { class: 'nota' }, 'El libro sale del stock' + (unidades ? ', junto con sus ' + unidades + ' unidades' : '') +
        '. El historial queda intacto, con sus compras y salidas.'),
    ], 'Eliminar libro', async () => {
      await Datos.eliminarLibro(libroId);
      datos = completar(await Datos.leer());
      salirLibro();
      avisar('Libro eliminado');
    });
    dialogo.querySelector('[type=submit]').className = 'destructivo';
  }

  function pintarLibro() {
    const proveedor = datos.config.proveedores.find((p) => p.id === ficha.proveedorId);
    const moneda = proveedor.monedaEntrada;
    migas.textContent = 'Calculadora / ' + proveedor.nombre + ' / Stock / ' + ficha.original;
    const precio = h('strong');
    const tope = compraMasCara(proveedor, ficha.libroId);
    const actualizar = () => {
      const costo = leerNumero(ficha.costo);
      try {
        precio.textContent = costo > 0 ? plata(proveedor.monedaSalida, precioDe(proveedor, costo, ficha.ops)) : '—';
      } catch (e) {
        precio.textContent = e.message;
      }
    };
    const generales = proveedor.opsLibro.filter((op) => Number(op.valor)).map((op) =>
      op.tipo === 'fijo' ? '+ ' + plata(op.moneda, Number(op.valor))
        : (op.tipo === 'comision' ? 'cubrir comisión ' : '+ ') + aTexto(op.valor) + '%');
    main.replaceChildren(...[
      boton('‹ Volver al stock', salirLibro, 'enlace'),
      h('h2', { class: 'seccion' }, 'Libro'),
      h('div', { class: 'grupo' }, fila('Título', campo(ficha.titulo, (v) => (ficha.titulo = v), { inputmode: 'text' }))),
      h('h2', { class: 'seccion' }, 'Precio'),
      h('div', { class: 'grupo' },
        fila('Costo de compra por unidad (' + moneda + ')', campo(ficha.costo, (v) => { ficha.costo = v; actualizar(); })),
        h('div', { class: 'fila' },
          h('span', null, 'Lo máximo que pagamos por unidad', h('small', null, tope
            ? 'Compra de ' + tope.cantidad + ' el ' + new Date(tope.fecha).toLocaleDateString('es-AR')
            : 'No hay compras registradas')),
          h('strong', null, tope ? plata(moneda, tope.unitario) : '—')),
        h('p', { class: 'nota' }, generales.length
          ? 'Recargos de ' + proveedor.nombre + ' (se cambian en configuración): ' + generales.join(', ') + '.'
          : proveedor.nombre + ' no tiene recargos generales.')),
      editorOperaciones('Recargos solo para este libro', ficha.ops, proveedor.monedaSalida, actualizar),
      h('div', { class: 'precio-final' }, h('span', null, 'Precio de venta por unidad'), precio),
      h('h2', { class: 'seccion' }, 'Unidades por depósito'),
      h('p', { class: 'nota' }, 'Para corregir un conteo. Las compras se cargan con “Sumar”, para que quede el costo.'),
      h('div', { class: 'grupo' }, (datos.config.depositos || []).map((d) => fila(d, campo(
        ficha.cantidades[d] ?? String(ficha.actuales[d] || 0), (v) => (ficha.cantidades[d] = v), { inputmode: 'numeric' })))),
      boton('Eliminar libro', hojaEliminar, 'enlace peligro ancho'),
      h('div', { class: 'acciones pie' }, boton('Cancelar', salirLibro), boton('Guardar cambios', guardarLibro, 'principal')),
    ].flat(3).filter(Boolean));
    actualizar();
  }

  function hojaDeposito() {
    let nombre = '';
    hoja('Nuevo depósito', [fila('Nombre', campo('', (v) => (nombre = v), { inputmode: 'text', required: true }))], 'Agregar depósito', async () => {
      const config = (await Datos.leer()).config;
      agregarDeposito(config, nombre);
      await Datos.guardarConfig(config);
      deposito = nombre.trim();
      await refrescar();
      avisar('Depósito agregado');
    });
  }

  function agregarDeposito(config, nombre) {
    const limpio = nombre.trim();
    if (!limpio) throw new Error('Escribí el nombre del depósito');
    config.depositos = config.depositos || [];
    if (config.depositos.some((d) => d.toLowerCase() === limpio.toLowerCase())) throw new Error('Ese depósito ya existe');
    config.depositos.push(limpio);
  }

  function hojaRenombrar(viejo) {
    let nombre = viejo;
    hoja('Cambiar nombre del depósito', [fila('Nombre', campo(viejo, (v) => (nombre = v), { inputmode: 'text', required: true }))], 'Cambiar nombre', async () => {
      const nuevo = nombre.trim();
      if (!nuevo) throw new Error('Escribí el nombre del depósito');
      if (nuevo === viejo) return;
      if (datos.config.depositos.some((d) => d !== viejo && d.toLowerCase() === nuevo.toLowerCase())) {
        throw new Error('Ese depósito ya existe');
      }
      await Datos.renombrarDeposito(viejo, nuevo);
      if (deposito === viejo) deposito = nuevo;
      if (borrador) borrador.depositos = borrador.depositos.map((d) => (d === viejo ? nuevo : d));
      datos = completar(await Datos.leer());
      pintar();
      avisar('Nombre cambiado');
    });
  }

  function pintarStock(proveedor) {
    const filtro = filtroDepositos();
    const libros = resumenStock(proveedor).filter((l) => !deposito || l.porDeposito[deposito] > 0);
    const unidades = libros.reduce((s, l) => s + (deposito ? l.porDeposito[deposito] : l.total), 0);
    const precio = (l) => {
      try {
        return l.costo > 0 ? plata(proveedor.monedaSalida, precioDe(proveedor, l.costo, proveedor.opsPorLibro?.[l.id])) : '—';
      } catch {
        return '—';
      }
    };
    return [
      filtro,
      h('div', { class: 'encabezado' },
        h('p', null, libros.length
          ? unidades + ' unidades ' + (deposito ? 'en este depósito' : 'en total')
          : deposito ? 'Este depósito está vacío.' : 'Todavía no hay libros en stock.'),
        puedeEditar() && boton('+ Libro nuevo', () => conPermiso(() => hojaMovimiento(proveedor, true)), 'principal')),
      libros.map((l) => h('article', { class: 'grupo libro' },
        h('div', { class: 'cabeza' },
          h('h3', null, l.titulo),
          puedeEditar() && boton('Editar', () => conPermiso(() => abrirLibro(proveedor, l)), 'chico')),
        h('dl', { class: 'datos' },
          h('div', null, h('dt', null, 'Unidades'), h('dd', null, deposito ? l.porDeposito[deposito] : l.total)),
          h('div', null, h('dt', null, 'Costo'), h('dd', null, plata(proveedor.monedaEntrada, l.costo))),
          h('div', null, h('dt', null, 'Precio de venta'), h('dd', null, precio(l)))),
        !deposito && h('p', { class: 'reparto' }, Object.entries(l.porDeposito).filter(([, n]) => n)
          .map(([d, n]) => h('span', null, d + ': ', h('b', null, n)))),
        puedeEditar() && h('div', { class: 'mover' },
          boton('− Sacar', () => conPermiso(() => hojaMovimiento(proveedor, false, l))),
          boton('+ Sumar', () => conPermiso(() => hojaMovimiento(proveedor, true, l)), 'sumar')))),
    ];
  }

  // ---------- Calculadora ----------

  const titulo = (paso, texto) => h('h2', { class: 'paso' }, h('span', null, paso), texto);

  // Las monedas y los recargos se definen solo en la configuración; acá se muestran.
  function pintarCalculo(proveedor) {
    const f = formularios[proveedor.id] || (formularios[proveedor.id] = {
      precio: '', envio: '', cantidad: '1', precioEsTotal: false, noAutor: false, libroId: '',
    });
    const entrada = proveedor.monedaEntrada, m = proveedor.monedaSalida;
    const libros = proveedor.usaStock ? resumenStock(proveedor) : [];
    const libro = libros.find((l) => l.id === f.libroId);
    if (libro) Object.assign(f, { precio: aTexto(Math.round(libro.costo * 100) / 100), precioEsTotal: false });

    const resultado = h('div', { class: 'tarjeta resultado', 'aria-live': 'polite' });
    const explicacion = h('p', { class: 'explicacion' });

    actualizarResultado = () => {
      const precio = leerNumero(f.precio), envio = leerNumero(f.envio), cantidad = leerNumero(f.cantidad) || 1;
      let r = null, error = '';
      if (precio !== null || envio !== null) {
        try {
          r = calcular({
            proveedor, opsExtra: libro && proveedor.opsPorLibro?.[libro.id], cotizaciones: datos.config.cotizaciones, porcentajeNoAutor: datos.config.porcentajeNoAutor,
            monedaEntrada: entrada, monedaSalida: m, noAutor: f.noAutor,
            precio: precio || 0, precioEsTotal: f.precioEsTotal, cantidad, envio,
          });
        } catch (e) {
          error = e.message + '. Se carga en la configuración.';
        }
      }
      const valorLibro = r && precio !== null ? r.libro : null;
      const gratis = Boolean(r && r.envioGratis);
      const valorEnvio = r && (envio !== null || gratis) ? r.envio : null;
      const rotuloLibro = r && r.cantidad > 1 ? 'Libros (' + r.cantidad + ')' : 'Libro';

      // Al copiar va el número solo, sin la moneda.
      const todo = [];
      if (valorLibro !== null) todo.push(rotuloLibro + ': ' + numero(valorLibro));
      if (valorEnvio !== null) todo.push('Envío: ' + (gratis ? 'gratis' : numero(valorEnvio)));
      if (todo.length > 1) todo.push('Total: ' + numero(r.total));

      const n = Math.max(1, Math.floor(cantidad));
      explicacion.textContent = precio === null || n === 1 ? ''
        : f.precioEsTotal
          ? plata(entrada, precio) + ' es lo que valen los ' + n + ' libros juntos.'
          : plata(entrada, precio) + ' vale cada libro; los ' + n + ' suman ' + plata(entrada, precio * n) + '.';

      const linea = (rotulo, valor, detalle, texto) => h('div', { class: 'linea' },
        h('span', null, rotulo, detalle && h('small', null, detalle)),
        h('strong', null, texto || (valor === null ? '—' : plata(m, valor))),
        valor === null || texto ? h('span', { class: 'hueco' }) : boton('Copiar', () => copiar(numero(valor)), 'chico'));

      resultado.classList.toggle('vacio', !r);
      resultado.replaceChildren(
        error ? h('p', { class: 'alerta' }, error) : '',
        !r && !error ? h('p', { class: 'ayuda' }, 'Cargá el precio para ver el resultado.') : '',
        linea(rotuloLibro, valorLibro, r && r.cantidad > 1 && valorLibro !== null ? plata(m, r.porEjemplar) + ' cada uno' : ''),
        linea('Envío', valorEnvio, gratis ? 'A partir de ' + proveedor.envioGratis.desde + ' libros' : '', gratis ? 'Gratis' : ''),
        r && libro && r.cantidad > libro.total ? h('p', { class: 'alerta' }, 'En stock hay ' + libro.total + '.') : '',
        h('div', { class: 'suma' }, h('p', { class: 'rotulo' }, 'Total en ' + m), h('p', { class: 'total' }, r ? plata(m, r.total) : '—')),
        h('button', { type: 'button', class: 'principal ancho', disabled: !r, onclick: () => copiar(todo.join('\n'), 'Detalle copiado') }, 'Copiar el detalle completo'));
    };

    const cambiar = (nombre) => (v) => { f[nombre] = v; actualizarResultado(); };
    const entradaCantidad = campo(f.cantidad, cambiar('cantidad'), { inputmode: 'numeric', id: 'cantidad' });
    const mover = (paso) => {
      entradaCantidad.value = String(Math.max(1, Math.floor(leerNumero(f.cantidad) || 1) + paso));
      cambiar('cantidad')(entradaCantidad.value);
    };
    const conMoneda = (control, clase = '') => h('div', { class: 'caja ' + clase }, h('span', null, entrada), control);
    const bloque = (rotulo, id, ...hijos) => h('div', { class: 'bloque' }, h('label', { for: id }, rotulo), ...hijos);

    const formulario = h('div', { class: 'tarjeta' },
      proveedor.usaStock && bloque('Libro en stock', 'libro', h('div', { class: 'caja' }, selector(
        [{ valor: '', texto: 'Precio manual' }, ...libros.map((l) => ({ valor: l.id, texto: l.titulo + ' (' + l.total + ')' }))],
        libro ? f.libroId : '', (v) => { f.libroId = v; if (!v) f.precio = ''; pintar(); }, { id: 'libro' }))),
      bloque(libro ? 'Costo de 1 libro (según stock)' : 'Precio del libro', 'precio',
        conMoneda(campo(f.precio, cambiar('precio'), { id: 'precio', placeholder: '0', readonly: !!libro }), 'grande'),
        !libro && h('p', { class: 'pregunta' }, 'Ese precio, ¿de cuántos libros es?'),
        !libro && segmentos([['unidad', 'De 1 libro'], ['total', 'De todos juntos']], f.precioEsTotal ? 'total' : 'unidad',
          (v) => (f.precioEsTotal = v === 'total')),
        !libro && explicacion),
      h('div', { class: 'doble' },
        bloque('Cantidad de libros', 'cantidad', h('div', { class: 'caja contador' },
          h('button', { type: 'button', 'aria-label': 'Un ejemplar menos', onclick: () => mover(-1) }, '−'),
          entradaCantidad,
          h('button', { type: 'button', 'aria-label': 'Un ejemplar más', onclick: () => mover(1) }, '+'))),
        bloque('Envío', 'envio',
          conMoneda(campo(f.envio, cambiar('envio'), { id: 'envio', placeholder: '0' })))),
      h('label', { class: 'opcion' },
        h('span', null, 'No autor', h('small', null, 'Suma ' + aTexto(datos.config.porcentajeNoAutor) + '% a los libros')),
        casilla(f.noAutor, cambiar('noAutor'))));

    actualizarResultado();
    return h('div', { class: 'columnas' },
      h('section', null, titulo('1', 'Datos'),
        h('p', { class: 'monedas' }, 'Se carga en ', h('b', null, entrada), ' y el resultado sale en ', h('b', null, m)),
        formulario),
      h('section', { class: 'lateral' }, titulo('2', 'Precio para comunicar'), resultado));
  }

  const segmentos = (opciones, actual, elegir, clase = 'segmentos') => h('div', { class: clase }, opciones.map(([v, t]) =>
    h('button', { type: 'button', 'aria-pressed': String(v === actual), onclick: () => { elegir(v); pintar(); } }, t)));

  function pintarCalculadora() {
    const activos = datos.config.proveedores.filter((p) => p.activo);
    if (!activos.length) {
      main.replaceChildren(h('p', { class: 'nota' }, 'No hay proveedores activos. Agregalos desde la configuración (la rueda).'));
      return;
    }
    const proveedor = activos.find((p) => p.id === proveedorId) || activos[0];
    proveedorId = proveedor.id;
    if (!proveedor.usaStock) solapa = 'calcular';
    migas.textContent = 'Calculadora / ' + proveedor.nombre + ({ stock: ' / Stock', historial: ' / Historial' }[solapa] || '');

    actualizarResultado = () => {};
    main.replaceChildren(...[
      segmentos(activos.map((p) => [p.id, p.nombre]), proveedor.id, (v) => (proveedorId = v)),
      proveedor.usaStock && segmentos([['calcular', 'Calcular'], ['stock', 'Stock'], ['historial', 'Historial']], solapa, (v) => (solapa = v), 'solapas'),
      solapa === 'calcular' ? pintarCalculo(proveedor)
        : h('div', { class: 'estrecho' }, (solapa === 'stock' ? pintarStock : pintarHistorial)(proveedor)),
    ].flat(3).filter(Boolean));
  }

  // ---------- Configuración ----------

  const TIPOS = [
    { valor: 'porcentaje', texto: 'Sumar porcentaje' },
    { valor: 'fijo', texto: 'Sumar fijo' },
    { valor: 'comision', texto: 'Cubrir comisión' },
  ];

  function editorOperaciones(titulo, lista, moneda, alCambiar) {
    return grupo(titulo,
      lista.map((op, i) => h('div', { class: 'fila operacion' },
        h('span', { class: 'orden' }, i + 1),
        selector(TIPOS, op.tipo, (v) => { op.tipo = v; op.moneda = v === 'fijo' ? op.moneda || moneda : undefined; pintar(); }, { 'aria-label': 'Operación' }),
        h('span', { class: 'par' },
          op.tipo === 'fijo' && selector(MONEDAS, op.moneda, (v) => { op.moneda = v; pintar(); }, { 'aria-label': 'Moneda del fijo' }),
          campo(aTexto(op.valor), (v) => { op.valor = leerNumero(v) || 0; alCambiar(); }, { 'aria-label': 'Valor' }),
          op.tipo !== 'fijo' && h('span', { class: 'sufijo' }, '%')),
        h('span', null,
          i > 0 && boton('↑', () => { lista.splice(i - 1, 0, lista.splice(i, 1)[0]); pintar(); }, 'enlace'),
          boton('Quitar', () => { lista.splice(i, 1); pintar(); }, 'enlace peligro')))),
      boton('+ Agregar operación', () => { lista.push({ tipo: 'porcentaje', valor: 0 }); pintar(); }, 'enlace fila'));
  }

  function ejemplo(p) {
    try {
      const r = calcular({
        proveedor: p, cotizaciones: borrador.cotizaciones, monedaEntrada: p.monedaEntrada, monedaSalida: p.monedaSalida,
        precio: 100, cantidad: 1, envio: 10,
      });
      return 'Ejemplo: un libro de ' + plata(p.monedaEntrada, 100) + ' con envío de ' + plata(p.monedaEntrada, 10) +
        ' da ' + plata(p.monedaSalida, r.libro) + ' y ' + plata(p.monedaSalida, r.envio) + ' de envío.';
    } catch (e) {
      return e.message + '.';
    }
  }

  function envioGratis(p) {
    return grupo('Envío gratis',
      fila('Ofrecer envío gratis', casilla(p.envioGratis.activo, (v) => { p.envioGratis.activo = v; pintar(); })),
      p.envioGratis.activo && fila('A partir de cuántos libros', campo(String(p.envioGratis.desde),
        (v) => (p.envioGratis.desde = Math.floor(leerNumero(v) || 0)), { inputmode: 'numeric' })));
  }

  function editorDepositos() {
    let nombre = '';
    const usado = (d) => datos.config.proveedores.some((p) => resumenStock(p).some((l) => l.porDeposito[d] > 0));
    return grupo('Depósitos',
      (borrador.depositos || []).map((d, i) => h('div', { class: 'fila' }, h('span', { class: 'detalle' }, d),
        datos.config.depositos.includes(d) && boton('Cambiar nombre', () => hojaRenombrar(d), 'enlace'),
        boton('Quitar', () => {
          if (usado(d)) return avisar('Ese depósito todavía tiene libros', true);
          borrador.depositos.splice(i, 1);
          pintar();
        }, 'enlace peligro'))),
      h('div', { class: 'fila' },
        campo('', (v) => (nombre = v), { inputmode: 'text', placeholder: 'Nombre del depósito', 'aria-label': 'Nombre del depósito nuevo' }),
        boton('Agregar depósito', () => {
          try {
            agregarDeposito(borrador, nombre);
            pintar();
          } catch (e) {
            avisar(e.message, true);
          }
        }, 'enlace')));
  }

  const campoCotizacion = (destino, moneda, vacio) =>
    fila('1 USD en ' + moneda, campo(aTexto(destino[moneda]), (v) => {
      const n = leerNumero(v);
      if (n > 0) destino[moneda] = n; else delete destino[moneda];
    }, { placeholder: vacio }));

  async function guardar() {
    if (borrador.proveedores.some((p) => !p.nombre.trim())) return avisar('Hay un proveedor sin nombre', true);
    try {
      await Datos.guardarConfig(borrador);
      datos.config = borrador;
      salirConfig();
      avisar('Configuración guardada');
    } catch (e) {
      avisar(e.message, true);
    }
  }

  function salirConfig() {
    vista = 'calculadora';
    borrador = editando = null;
    for (const k of Object.keys(formularios)) delete formularios[k];
    pintar();
  }

  function pintarConfig() {
    const p = borrador.proveedores.find((x) => x.id === editando);
    migas.textContent = 'Calculadora / Configuración' + (p ? ' / ' + (p.nombre || 'Nuevo proveedor') : '');
    const acciones = h('div', { class: 'acciones pie' },
      boton('Descartar cambios', salirConfig), boton('Guardar para todos', guardar, 'principal'));

    if (p) {
      const textoEjemplo = h('p', { class: 'ejemplo' }, ejemplo(p));
      const actualizar = () => (textoEjemplo.textContent = ejemplo(p));
      main.replaceChildren(...[
        boton('‹ Configuración', () => { editando = null; pintar(); }, 'enlace'),
        grupo('Proveedor',
          fila('Nombre', campo(p.nombre, (v) => (p.nombre = v), { inputmode: 'text' })),
          fila('Se ingresa en', selector(MONEDAS, p.monedaEntrada, (v) => { p.monedaEntrada = v; pintar(); })),
          fila('Resultado en', selector(MONEDAS, p.monedaSalida, (v) => { p.monedaSalida = v; pintar(); })),
          fila('Activo', casilla(p.activo, (v) => (p.activo = v))),
          fila('Controla stock', casilla(p.usaStock, (v) => (p.usaStock = v)))),
        editorOperaciones('Precio del libro (en este orden)', p.opsLibro, p.monedaSalida, actualizar),
        editorOperaciones('Envío (en este orden)', p.opsEnvio, p.monedaSalida, actualizar),
        envioGratis(p),
        textoEjemplo,
        grupo('Cotización propia (vacío usa la general)',
          ['ARS', 'EUR', 'MXN'].map((m) => campoCotizacion(p.cotizaciones, m, 'General'))),
        acciones,
      ].flat(3).filter(Boolean));
      return;
    }

    main.replaceChildren(...[
      grupo('Cotizaciones generales', ['ARS', 'EUR', 'MXN'].map((m) => campoCotizacion(borrador.cotizaciones, m, 'Sin cargar'))),
      editorDepositos(),
      grupo('Recargos generales',
        fila('No autor (%)', campo(aTexto(borrador.porcentajeNoAutor), (v) => (borrador.porcentajeNoAutor = leerNumero(v) || 0)))),
      grupo('Proveedores',
        borrador.proveedores.map((x) => h('button', { type: 'button', class: 'fila', onclick: () => { editando = x.id; pintar(); } },
          h('span', null, x.nombre || 'Sin nombre'), h('span', { class: 'sufijo' }, (x.activo ? 'Activo' : 'Inactivo') + ' ›'))),
        boton('+ Nuevo proveedor', () => {
          const nuevo = {
            id: 'p' + Date.now().toString(36), nombre: '', activo: true, usaStock: false,
            monedaEntrada: 'USD', monedaSalida: 'USD', cotizaciones: {}, opsLibro: [], opsEnvio: [],
            envioGratis: { activo: false, desde: 20 },
          };
          borrador.proveedores.push(nuevo);
          editando = nuevo.id;
          pintar();
        }, 'enlace fila')),
      acciones,
    ].flat(3).filter(Boolean));
  }

  // ---------- Arranque ----------

  function completar(leido) {
    for (const p of leido.config.proveedores) {
      p.envioGratis = p.envioGratis || { activo: Boolean(p.usaStock), desde: 20 };
    }
    return leido;
  }

  function pintar() {
    main.className = vista === 'calculadora' ? '' : 'estrecho';
    if (vista === 'config') pintarConfig(); else if (vista === 'libro') pintarLibro(); else pintarCalculadora();
  }

  async function refrescar() {
    datos = completar(await Datos.leer());
    if (vista === 'calculadora') pintar();
  }

  // Relee la base para tomar cambios de otros, sin interrumpir a quien está escribiendo.
  async function revisarCambios() {
    if (document.hidden || dialogo.open || vista !== 'calculadora' || !datos) return;
    try {
      const actual = await Datos.sesion();
      if (!actual || actual.sinAcceso) return location.reload();
      const cambioPermiso = actual.editor !== usuario.editor;
      usuario = actual;
      mostrarSesion();
      const nuevos = completar(await Datos.leer());
      document.body.classList.remove('sin-conexion');
      if (!cambioPermiso && JSON.stringify(nuevos) === JSON.stringify(datos)) return;
      if (document.activeElement && main.contains(document.activeElement) && document.activeElement.matches('input, select')) return;
      datos = nuevos;
      pintar();
      avisar('Se actualizaron los valores');
    } catch {
      document.body.classList.add('sin-conexion');
    }
  }

  const rueda = document.getElementById('rueda');
  const pie = document.getElementById('sesion');

  function mostrarSesion() {
    rueda.hidden = !puedeEditar();
    pie.replaceChildren(...(usuario && usuario.email
      ? [h('span', null, usuario.email + (usuario.editor ? '' : ' · solo consulta')), boton('Salir', salir, 'enlace')]
      : []));
  }

  async function salir() {
    try {
      await Datos.salir();
    } catch (e) {
      return avisar(e.message, true);
    }
    location.reload();
  }

  function pintarIngreso() {
    let email = '', password = '';
    const error = h('p', { class: 'error-texto' });
    const enviar = h('button', { type: 'submit', class: 'principal ancho' }, 'Ingresar');
    migas.textContent = 'Calculadora / Ingresar';
    main.className = 'estrecho';
    main.replaceChildren(h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        enviar.disabled = true;
        error.textContent = '';
        try {
          await Datos.ingresar(email.trim(), password);
          await iniciar();
        } catch (err) {
          error.textContent = err.message;
          enviar.disabled = false;
        }
      },
    },
      h('p', { class: 'nota' }, 'Usá el mismo correo y contraseña que en el timer.'),
      h('div', { class: 'grupo' },
        fila('Correo', campo('', (v) => (email = v), { type: 'email', inputmode: 'email', autocomplete: 'username', required: true })),
        fila('Contraseña', campo('', (v) => (password = v), { type: 'password', inputmode: 'text', autocomplete: 'current-password', required: true }))),
      error, enviar));
  }

  async function iniciar() {
    usuario = await Datos.sesion();
    mostrarSesion();
    if (!usuario) return pintarIngreso();
    if (usuario.sinAcceso) {
      main.replaceChildren(h('p', { class: 'error-texto' }, 'Tu usuario no tiene acceso a la calculadora. Pedíselo al administrador.'));
      return;
    }
    await refrescar();
  }

  rueda.addEventListener('click', () => {
    if (!datos) return;
    conPermiso(async () => {
      try {
        datos = completar(await Datos.leer());
      } catch (e) {
        return avisar(e.message, true);
      }
      borrador = structuredClone(datos.config);
      vista = 'config';
      editando = null;
      pintar();
    });
  });
  document.addEventListener('visibilitychange', revisarCambios);
  setInterval(revisarCambios, 60000);
  document.getElementById('modo').hidden = Datos.enLinea;
  rueda.hidden = true;

  iniciar().catch((e) => main.replaceChildren(h('p', { class: 'error-texto' }, e.message)));
})();
